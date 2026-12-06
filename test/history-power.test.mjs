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





const rules=get('geneOrderPowerRules'),groups=['consecutive_uses','battle_turn','turns_since_entry','self_fainted_count','target_fainted_count','target_switched_this_turn'];
function board(moves,options={}){return make({moves,player:[base({hp:3000,skillIds:moves.map(m=>m.skill_id)}),base({character_id:'own_bench',hp:3000,skillIds:moves.map(m=>m.skill_id)})],enemy:[base({character_id:'other',hp:3000,skillIds:moves.map(m=>m.skill_id)}),base({character_id:'enemy_bench',hp:3000,skillIds:moves.map(m=>m.skill_id)})],...options});}
const powerMove=(group,patch={})=>({...strike,cost:0,power_rule:group,...patch});
function table(b,group,entries){b.powerRules=new Map(b.powerRules);b.powerRules.set(group,entries.map(([min,max,mult],i)=>({power_rule_id:group+'_'+i,power_rule_group:group,min_ratio:min,max_ratio:max,power_multiplier:mult})));}
const ref=(b,group,m=b.skills.get('attack'),side='player')=>go.powerReferenceValue(group,active(b,side),active(b,side==='player'?'enemy':'player'),{battle:b,side,move:m,turn:b.turn});
const historySnap=v=>JSON.stringify(v,(_,x)=>Object.prototype.toString.call(x)==='[object Map]'?[...x]:Object.prototype.toString.call(x)==='[object Set]'?[...x]:x);

test('six history groups use five columns and validate their unused example ranges',()=>{
 assert.equal(rules.references.size,29);assert.equal(Object.keys(rows('power_rule')[0]).length,5);for(const group of groups){assert.ok(rules.reference(group));assert.ok(rules.supported(group,powerRules.get(group)));assert.equal([...skills.values()].some(m=>m.power_rule===group),false);}
});
test('consecutive execution prospective values start at 1 and increase once per use under power_cap',()=>{
 const m=powerMove('consecutive_uses',{power_cap:200}),b=board([m]);table(b,m.power_rule,[[1,1,1],[2,2,2],[3,null,3]]);for(let n=1;n<=4;n++){const before=historySnap(b),p=go.previewDamage(b,'player',m);assert.equal(ref(b,m.power_rule,m),n);assert.equal(historySnap(b),before);const out=cast(b,m);assert.equal(out.events.find(e=>e.type==='move').power,Math.min(80*n,200));assert.equal(p.power,Math.min(80*n,200));assert.equal(active(b).moveExecutionHistory.consecutive,n);}
});
test('different skill, common dodge, forced skip, switch and KO reset the consecutive chain',()=>{
 const m=powerMove('consecutive_uses'),other={...strike,cost:0,skill_id:'other'},dodge=skills.get('skill_000'),b=board([m,other,dodge]);cast(b,m);cast(b,m);cast(b,other);assert.equal(active(b).moveExecutionHistory.lastSkillId,'other');assert.equal(ref(b,m.power_rule,m),1);cast(b,m);cast(b,dodge);assert.equal(active(b).moveExecutionHistory.consecutive,0);cast(b,m);round(b);assert.equal(active(b).moveExecutionHistory.consecutive,0);cast(b,m);const old=active(b);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(old.moveExecutionHistory.consecutive,0);assert.equal(active(b).moveExecutionHistory.consecutive,0);go.applyHPDamage(active(b),active(b).hp);assert.equal(active(b).moveExecutionHistory.consecutive,0);
});
for(const reason of ['dodge','immune','decoy'])test(reason+' still counts each executed move',()=>{
 const m=powerMove('consecutive_uses',{element:reason==='immune'?'earth':'none'}),b=board([m],{enemy:[base({character_id:'other',hp:3000,element_1:reason==='immune'?'wind':'none'})]});for(let n=1;n<=2;n++){if(reason==='dodge')active(b,'enemy').dodgeActive=true;if(reason==='decoy')active(b,'enemy').decoy={hp:9999,maxHp:9999};cast(b,m);assert.equal(active(b).moveExecutionHistory.consecutive,n);}
});
for(const id of ['sleep','paralysis'])test(id+' inability breaks the chain without counting the failed move',()=>{
 const m=powerMove('consecutive_uses'),b=board([m]);cast(b,m);cast(b,m);attach(active(b),id);b.random=()=>0;const out=cast(b,m);assert.ok(out.events.some(e=>e.type==='action-failed'));assert.equal(active(b).moveExecutionHistory.consecutive,0);active(b).statuses=[];assert.equal(ref(b,m.power_rule,m),1);
});
test('EN loss after selection breaks the chain, then the next successful action starts at 1',()=>{
 const m=powerMove('consecutive_uses',{cost:1}),drain=move('en_down1','enemy',{priority:9}),b=board([m,drain]);active(b).energy=7;cast(b,m);active(b).energy=1;const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(drain.skill_id)});assert.ok(out.events.some(e=>e.type==='insufficient-energy'));assert.equal(active(b).moveExecutionHistory.consecutive,0);active(b).energy=7;cast(b,m);assert.equal(active(b).moveExecutionHistory.consecutive,1);
});
test('battle turn and active residence count diverge on a normal switch and reentry',()=>{
 const m=powerMove('battle_turn'),b=board([m]);assert.equal(ref(b,'battle_turn'),1);assert.equal(ref(b,'turns_since_entry'),1);round(b);round(b);assert.equal(ref(b,'battle_turn'),3);assert.equal(ref(b,'turns_since_entry'),3);const before=historySnap(b),p=go.previewSwitch(b,'player',1,'normal');assert.equal(historySnap(b),before);assert.equal(active(p).enteredTurn,b.turn);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(ref(b,'battle_turn'),4);assert.equal(ref(b,'turns_since_entry'),2);go.resolveTurn(b,{player:{type:'switch',index:0},enemy:wait});assert.equal(ref(b,'turns_since_entry'),2);assert.equal(active(b).moveExecutionHistory.consecutive,0);
});
test('post-attack switch records entry in the same turn and excludes mere selection',()=>{
 const m=powerMove('target_switched_this_turn'),shift=move('none','self',{skill_id:'shift',priority:9,effect1:'none',battle_effect1:'switch_after_attack',battle_effect_chance1:100}),b=board([m,shift]);assert.equal(ref(b,m.power_rule,m),0);const before=go.previewDamage(b,'player',m).power;const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(shift.skill_id)});assert.equal(before,80);assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,120);assert.equal(b.active.enemy,1);assert.equal(ref(b,'turns_since_entry',m,'enemy'),2);assert.equal(ref(b,m.power_rule,m),0);
});
test('normal switch changes reference at execution, then history clears at turn end',()=>{
 const m=powerMove('target_switched_this_turn'),b=board([m]);assert.equal(ref(b,m.power_rule,m),0);const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:{type:'switch',index:1}});assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,120);assert.equal(ref(b,m.power_rule,m),0);assert.equal(b.switchedThisTurn.enemy,false);
});
test('end-of-turn replacement begins at one on the next turn and does not count as a switch',()=>{
 const hit={...strike,cost:0,power:99999},b=board([hit],{manualSwitches:true});const old=active(b,'enemy');go.recordMoveExecution(old,hit);const out=cast(b,hit);assert.equal(out.pendingSwitch.reason,'replacement');assert.equal(b.turn,1);assert.equal(old.moveExecutionHistory.consecutive,0);assert.equal(ref(b,'target_switched_this_turn',hit),0);go.continueSwitch(b,'enemy',1);assert.equal(b.turn,2);assert.equal(ref(b,'turns_since_entry',hit,'enemy'),1);assert.equal(ref(b,'battle_turn',hit),2);assert.equal(ref(b,'target_switched_this_turn',hit),0);assert.equal(ref(b,'target_fainted_count',hit),1);
});
for(const count of [1,2,4,6])test('KO count follows actual team size '+count+' and never treats a bench switch as a faint',()=>{
 const m=powerMove('self_fainted_count'),members=Array.from({length:count},(_,i)=>base({character_id:'f'+i,skillIds:[m.skill_id]})),b=board([m],{player:members,enemy:members.map((c,i)=>({...c,character_id:'e'+i}))});assert.equal(ref(b,'self_fainted_count'),0);for(let i=1;i<count;i++)go.applyHPDamage(b.teams.player[i],b.teams.player[i].hp);assert.equal(ref(b,'self_fainted_count'),count-1);assert.equal(ref(b,'target_fainted_count'),0);
});
test('form change preserves entry timestamp and consecutive history when the actual move ID is unchanged',()=>{
 const fd=get('geneOrderFormData'),forms=new Map(rows('form').map(fd.normalize).map(f=>[f.form_id,{...f,...Object.fromEntries(fd.skillColumns.map(k=>[k,'']))}])),species=get('masterIdLookup')(rows('species'),'species_id'),c=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),m=powerMove('consecutive_uses');c.skillIds=[m.skill_id];const b=board([m],{player:[c],forms}),f=active(b);cast(b,m);const entered=f.enteredTurn;go.applyHPDamage(f,Math.ceil(f.maxHp*.6));assert.ok(f.form);assert.equal(f.enteredTurn,entered);assert.equal(f.moveExecutionHistory.consecutive,1);cast(b,m);assert.equal(f.moveExecutionHistory.consecutive,2);
});
for(const group of ['consecutive_uses','battle_turn','turns_since_entry'])test(group+' has minimum 1 and unbounded integer coverage',()=>{
 const row=(id,min,max)=>({power_rule_id:id,power_rule_group:group,min_ratio:min,max_ratio:max,power_multiplier:1});assert.ok(rules.issues([row('a',0,null)],{complete:true}).length);assert.equal(rules.issues([row('a',1,1),row('b',2,null)],{complete:true}).length,0);assert.ok(rules.issues([row('a',1,2),row('b',3,null)],{complete:true}).some(e=>e.message.includes('網羅')));assert.equal(rules.preview(group,[row('a',1,null)],80,1000000).power,80);
});
test('AI and cloned switch previews carry independent histories without touching real state',()=>{
 const m=powerMove('consecutive_uses'),b=board([m]);cast(b,m);const before=historySnap(b),view=ai.observe(b,'player',{revealFixedMoves:true});assert.notEqual(active(view).moveExecutionHistory,active(b).moveExecutionHistory);assert.equal(go.previewDamage(view,'player',m).power,120);ai.evaluate(view);go.previewSwitch(b,'player',1,'normal');assert.equal(historySnap(b),before);
});
test('private enemy bench faints use conservative ranges without disclosing unseen team details',()=>{
 const m=powerMove('target_fainted_count'),b=board([m],{enemy:[base({character_id:'e0',hp:3000,skillIds:[m.skill_id]}),base({character_id:'e1'}),base({character_id:'e2'})]});table(b,m.power_rule,[[0,1,1],[1,2,2],[2,null,3]]);const prior=ai.observe(b,'player',{revealFixedMoves:true}),first=go.previewDamage(prior,'player',m);go.applyHPDamage(b.teams.enemy[2],b.teams.enemy[2].hp);const view=ai.observe(b,'player',{revealFixedMoves:true}),second=go.previewDamage(view,'player',m);assert.equal(view.teams.enemy.length,1);assert.equal(first.power,second.power);assert.equal(second.powerRange.min,80);assert.equal(second.powerRange.max,240);assert.equal(ref(b,m.power_rule),1);
});

test('charging counts once at start and release uses its booked power without incrementing history',()=>{
 const m={...skills.get('skill_054'),skill_id:'fixture_history_charge',cost:0,power:80,power_rule:'consecutive_uses',power_cap:9999,effect1:'none',effect2:'none',effect3:'none'},b=board([m]);
 for(let n=1;n<=3;n++){
  const untouched=historySnap(b),p=go.previewDamage(b,'player',m),releasePreview=go.previewRelease(b,'player',m,p);assert.equal(historySnap(b),untouched);assert.equal(p.reason,'charging');assert.equal(p.power,n===1?80:120);assert.equal(releasePreview.power,p.power);
  const start=cast(b,m);assert.equal(start.events.find(e=>e.type==='charge').power,p.power);assert.equal(active(b).moveExecutionHistory.consecutive,n);assert.equal(ref(b,m.power_rule,m),n);const release=cast(b,m);assert.equal(release.events.find(e=>e.type==='move').power,p.power);assert.equal(active(b).moveExecutionHistory.consecutive,n);assert.equal(active(b).pending,null);
 }
});

test('interrupted charging clears history, then release restarts at one but preserves booked power',()=>{
 const m={...skills.get('skill_054'),skill_id:'fixture_interrupted_charge',cost:0,power:80,power_rule:'consecutive_uses',effect1:'none',effect2:'none',effect3:'none'},b=board([m]);cast(b,m);cast(b,m);cast(b,m);assert.equal(active(b).moveExecutionHistory.consecutive,2);const booked=active(b).pending.power;attach(active(b),'sleep');const failed=cast(b,m);assert.ok(failed.events.some(e=>e.type==='action-failed'));assert.equal(active(b).moveExecutionHistory.consecutive,0);assert.ok(active(b).pending);active(b).statuses=[];const out=cast(b,m);assert.equal(out.events.find(e=>e.type==='move').power,booked);assert.equal(active(b).moveExecutionHistory.consecutive,1);
});

test('an invalid selection leaves accepted execution history and RNG untouched',()=>{
 const m=powerMove('consecutive_uses'),b=board([m]);cast(b,m);const before=historySnap(b);assert.throws(()=>go.resolveTurn(b,{player:use('missing_skill'),enemy:wait}));assert.equal(historySnap(b),before);
});

test('inbound private KO-count predictions use the conservative upper bound without revealing bench HP',()=>{
 const m=powerMove('self_fainted_count'),b=board([m],{enemy:[base({character_id:'e0',hp:3000,skillIds:[m.skill_id]}),base({character_id:'e1'}),base({character_id:'e2'})]});table(b,m.power_rule,[[0,1,1],[1,2,2],[2,null,3]]);const view=ai.observe(b,'player',{revealFixedMoves:true}),p=go.previewDamage(view,'enemy',m);assert.equal(p.power,240);assert.equal(p.powerRange.min,80);assert.equal(p.powerRange.max,240);assert.equal(view.teams.enemy.length,1);
});

for(const group of groups)test('authoritative server and restoration preserve '+group+' without publishing private history',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:6512,captureFrames:true}),b=session.battle,m=powerMove(group,{skill_id:'fixture_history_network',power:20,priority:9,hit_type:'sure_hit'}),idle={...strike,skill_id:'fixture_idle',cost:0,power:1,priority:-9};b.skills.set(m.skill_id,m);b.skills.set(idle.skill_id,idle);
 for(const side of ['player','enemy']){const f=active(b,side);f.base={...f.base,skillIds:[m.skill_id,idle.skill_id],regen_value:0,energy_charge:0,evasion_percent:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.hp=f.maxHp=3000;}
 let accepted;const resolve=session.resolveTurn;session.resolveTurn=actions=>(accepted=resolve(actions));const packets=[],flow=new BattleFlow(adapter,session,'fixture_history',(side,packet)=>packets.push({side,packet})),command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra});
 for(let n=1;n<=2;n++){
  command('player','battle_ack');command('enemy','battle_ack');const expected=go.previewDamage(b,'player',m).power;command('player','action',{action:use(m.skill_id)});assert.equal(session.history.length,n-1);const before=historySnap(b);flow.setPaused(true);for(const side of ['player','enemy']){const restored=flow.restore(side);assert.equal(restored.prompt.selected[side==='player'?'self':'opponent'],true);assert.equal(restored.state.opponent.hp,undefined);for(const key of ['moveExecutionHistory','enteredTurn','revealedFaints','switchedThisTurn','faintCountKnowledge','seed'])assert.equal(JSON.stringify(restored).includes('"'+key+'"'),false,key);}
  assert.equal(historySnap(b),before);flow.setPaused(false);command('enemy','action',{action:use(idle.skill_id)});assert.equal(flow.phase,'playback');assert.equal(session.history.length,n);const latest=packets.filter(x=>x.side==='player'&&x.packet.type==='battle_update').at(-1).packet;assert.equal(accepted.events.find(e=>e.type==='move'&&e.moveId===m.skill_id).power,expected);assert.ok(latest.events.some(e=>e.type==='move'&&e.move===m.name));assert.equal(latest.events.some(e=>Object.hasOwn(e,'power')),false);assert.equal(b.turn,n+1);assert.equal(active(b).moveExecutionHistory.consecutive,n);assert.equal(active(b).enteredTurn,1);
 }
});

test('a changed form moveset uses executed skill IDs instead of inherited slot numbers',()=>{
 const first=powerMove('consecutive_uses'),second=powerMove('consecutive_uses',{skill_id:'changed_form_move'}),b=board([first,second]);cast(b,first);cast(b,first);const f=active(b);f.base={...f.base,skillIds:[second.skill_id]};assert.equal(go.previewDamage(b,'player',second).power,80);cast(b,second);assert.equal(f.moveExecutionHistory.lastSkillId,second.skill_id);assert.equal(f.moveExecutionHistory.consecutive,1);assert.notEqual(go.checkAction(b,'player',use(first.skill_id)),null);
});

test('a slower post-attack switch does not retroactively boost an already executed attack',()=>{
 const m=powerMove('target_switched_this_turn',{priority:9}),shift=move('none','self',{skill_id:'late_shift',priority:-9,effect1:'none',battle_effect1:'switch_after_attack',battle_effect_chance1:100}),b=board([m,shift]);const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(shift.skill_id)});assert.equal(out.events.find(e=>e.type==='move'&&e.side==='player').power,80);assert.equal(b.active.enemy,1);assert.equal(b.switchedThisTurn.enemy,false);
});

test('poison KO breaks the chain and is counted independently of direct damage',()=>{
 const m=powerMove('consecutive_uses'),b=board([m]);cast(b,m);active(b).hp=1;attach(active(b),'poison');cast(b,m);assert.equal(b.teams.player[0].fainted,true);assert.equal(b.teams.player[0].moveExecutionHistory.consecutive,0);assert.equal(ref(b,'self_fainted_count'),1);assert.equal(ref(b,'turns_since_entry'),1);assert.equal(b.revealedFaints.player.size,1);
});

test('repeated previews do not add to the single execution count of an accepted move',()=>{
 const m=powerMove('consecutive_uses',{power:10}),b=board([m]);for(let n=1;n<=2;n++){for(let i=0;i<3;i++)go.previewDamage(b,'player',m);cast(b,m);assert.equal(active(b).moveExecutionHistory.consecutive,n);}
});
