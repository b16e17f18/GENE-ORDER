import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { battleSkillCatalog } from '../test-support/skill-catalog.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const ctx = vm.createContext({ document: { addEventListener() {} } });
for (const file of ['data-validation.js','passive.js','battle-core.js','battle-ai.js','bgm.js','dialogue-manager.js','app.js']) vm.runInContext(read(file), ctx, { filename: file });
const get = expression => vm.runInContext(expression, ctx);
const go = get('geneOrderBattle'), ai = get('geneOrderAI'), contract = get('geneOrderDamageReferences');
const rows = name => get('rowsFromCsv')(read('data/' + name + '.csv'));
const elements = get('masterIdLookup')(rows('element'), 'element_id');
const chart = new Map();
for (const row of rows('element_effectiveness')) {
  if (!chart.has(row.attack_element)) chart.set(row.attack_element, new Map());
  chart.get(row.attack_element).set(row.defense_element, Number(row.multiplier));
}
const effects = new Map(rows('effect').map(row => [row.effect_id, get('normalizeEffect')(row)]));
const battleEffects = new Map(rows('battle_effect').map(row => [row.battle_effect_id, get('normalizeBattleEffect')(row)]));
const skills = new Map(rows('skill').filter(row => row.name).map(row => [row.skill_id, get('normalizeSkill')(row, elements)]));
const powerRules = new Map();
for (const row of rows('power_rule').map(get('normalizePowerRule'))) {
  if (!powerRules.has(row.power_rule_group)) powerRules.set(row.power_rule_group, []);
  powerRules.get(row.power_rule_group).push(row);
}
const types = get('geneOrderPassives.readTypes')(rows('passive_type'));
const statusIds = get('geneOrderStatusIds')([...effects.values()]);
const passives = new Map(rows('passive').filter(row => row.name).map(row => [row.passive_id, get('geneOrderPassives.normalize')(row, elements, statusIds, types)]));
Object.assign(get('state'), { effects, battleEffects, skills, passives });
const stats = ['phy_atk','phy_def','sp_atk','sp_def','speed'];
const strike = { skill_id:'fixture_reference',name:'参照検証',category:'attack',attack_type:'physical',element:'none',power:80,cost:0,priority:9,hit_type:'sure_hit' };
const base = patch => ({ character_id:'fixture',name:'Fixture',hp:5000,phy_atk:120,phy_def:180,sp_atk:240,sp_def:300,speed:360,element_1:'none',element_2:null,regen_value:0,energy_charge:0,skillIds:[strike.skill_id],...patch });
function board(move = strike, options = {}) {
  return go.createBattle({ effects,battleEffects,powerRules,passives,effectiveness:chart,skills:battleSkillCatalog(skills,[move]),
    player:[base()],enemy:[base({character_id:'target',name:'Target',phy_atk:210,phy_def:270,sp_atk:330,sp_def:390,speed:450})],random:()=>.99,...options });
}
const active = (battle, side = 'player') => go.activeFighter(battle, side);
const cast = (battle, move = strike) => go.resolveTurn(battle, { player:{type:'move',moveId:move.skill_id},enemy:{type:'wait'} });
const snap = value => JSON.stringify(value, (_, item) => Object.prototype.toString.call(item) === '[object Map]' || Object.prototype.toString.call(item) === '[object Set]' ? [...item] : item);
const attach = (fighter, id) => fighter.statuses.push({definition:effects.get(id),turns:5});
function trait(fighter, stat, value, type = 'conditional_stat_multiplier') {
  const passive = get('geneOrderPassives.normalize')({passive_id:'fixture_trait',name:'能力検証',passive_type1:type,target_id1:stat,value1:String(value),condition1:''},elements,statusIds,types);
  assert.equal(passive.status,'implemented');fighter.passive=passive;fighter.passiveEffects=passive.effects;
}

const flags=['ignore_attack_stage','ignore_defense_stage','ignore_attack_status','ignore_defense_status'];
const bits=mask=>Object.fromEntries(flags.map((flag,index)=>[flag,Boolean(mask&(1<<index))]));
const rawMove=patch=>({...rows('skill').find(row=>row.category==='attack'&&Number(row.power)>0),...patch});

for(const source of ['self','enemy'])for(const stat of stats)for(const stage of [-2,4])test(`${source} ${stat} rank ${stage} is ignored only for the numerator`,()=>{
 const move={...strike,attack_stat:stat,attack_stat_source:source,ignore_attack_stage:true},b=board(move),owner=active(b,source==='self'?'player':'enemy'),d=active(b,'enemy');owner.stages[stat]=stage;const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.attack,owner.base[stat]);assert.equal(p.defense,go.statValue(d,'phy_def',{opponent:active(b)}));assert.equal(snap(b),before);assert.equal(owner.stages[stat],stage);
});
for(const stat of stats)for(const stage of [-2,4])test(`${stat} rank ${stage} is ignored only for the denominator`,()=>{
 const move={...strike,defense_stat:stat,ignore_defense_stage:true},b=board(move),d=active(b,'enemy');d.stages[stat]=stage;active(b).stages.phy_atk=2;const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.attack,240);assert.equal(p.defense,d.base[stat]);assert.equal(snap(b),before);assert.equal(d.stages[stat],stage);
});
for(const source of ['self','enemy'])for(const [stat,id]of [['phy_atk','burn'],['sp_atk','frostbite'],['speed','paralysis']])test(`${source} ${id} multiplier on ${stat} is ignored without discarding its rank`,()=>{
 const move={...strike,attack_stat:stat,attack_stat_source:source,ignore_attack_status:true},b=board(move),f=active(b,source==='self'?'player':'enemy');attach(f,id);f.stages[stat]=2;const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.attack,f.base[stat]*2);assert.equal(go.statValue(f,stat,{opponent:active(b,source==='self'?'enemy':'player')}),Math.floor(f.base[stat]*2*effects.get(id).stat_modifier_multiplier));assert.equal(snap(b),before);assert.equal(f.statuses[0].definition.effect_id,id);
});
for(const [stat,id]of [['phy_atk','burn'],['sp_atk','frostbite'],['speed','paralysis']])test(`defender ${stat} ignores ${id} while preserving rank and condition`,()=>{
 const move={...strike,defense_stat:stat,ignore_defense_status:true},b=board(move),f=active(b,'enemy');attach(f,id);f.stages[stat]=-2;const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.defense,Math.floor(f.base[stat]/2));assert.equal(snap(b),before);assert.equal(f.statuses.length,1);
});
for(let mask=0;mask<16;mask++)test('independent stage/status flag combination '+mask+' agrees in preview and execution',()=>{
 const selected=bits(mask),move={...strike,attack_stat:'sp_atk',defense_stat:'phy_atk',...selected},b=board(move),a=active(b),d=active(b,'enemy');a.stages.sp_atk=2;d.stages.phy_atk=-2;attach(a,'frostbite');attach(d,'burn');const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.attack,Math.floor(240*(selected.ignore_attack_stage?1:2)*(selected.ignore_attack_status?1:.5)));assert.equal(p.defense,Math.floor(210*(selected.ignore_defense_stage?1:.5)*(selected.ignore_defense_status?1:.5)));assert.equal(snap(b),before);const out=cast(b,move),event=out.events.find(e=>e.type==='move'&&e.side==='player');assert.equal(event.actualDamage,p.actualDamage);assert.equal(a.stages.sp_atk,2);assert.equal(d.stages.phy_atk,-2);assert.equal(a.statuses.length,1);assert.equal(d.statuses.length,1);
});

test('the same borrowed SP can independently ignore numerator or denominator corrections',()=>{
 const move={...strike,attack_stat_source:'enemy',attack_stat:'speed',defense_stat:'speed',ignore_attack_stage:true,ignore_attack_status:true},b=board(move),d=active(b,'enemy');d.stages.speed=4;attach(d,'paralysis');let p=go.previewDamage(b,'player',move);assert.equal(p.attack,450);assert.equal(p.defense,675);p=go.previewDamage(b,'player',{...move,ignore_attack_stage:false,ignore_attack_status:false,ignore_defense_stage:true,ignore_defense_status:true});assert.equal(p.attack,675);assert.equal(p.defense,450);assert.equal(d.stages.speed,4);assert.equal(d.statuses.length,1);
});

test('status-based passive multipliers remain active when direct status and stage multipliers are ignored',()=>{
 const move={...strike,ignore_attack_stage:true,ignore_attack_status:true},b=board(move),a=active(b);attach(a,'burn');a.stages.phy_atk=4;const passive=get('geneOrderPassives.normalize')({passive_id:'fixture_conditional',name:'状態能力',passive_type1:'conditional_stat_multiplier',target_id1:'pa',value1:'1.5',condition1:'status'},elements,statusIds,types);assert.equal(passive.status,'implemented');a.passive=passive;a.passiveEffects=passive.effects;const p=go.previewDamage(b,'player',move);assert.equal(p.attack,180);assert.equal(p.attackPassives.length,1);const out=cast(b,move);assert.ok(out.events.some(e=>e.type==='passive'&&e.passive==='fixture_conditional'));assert.equal(a.stages.phy_atk,4);assert.equal(a.statuses[0].definition.effect_id,'burn');
});

test('denominator passive multiplier remains when its rank and status multiplier are ignored',()=>{
 const move={...strike,defense_stat:'sp_atk',ignore_defense_stage:true,ignore_defense_status:true},b=board(move),d=active(b,'enemy');attach(d,'frostbite');d.stages.sp_atk=-4;trait(d,'sa',1.5);const p=go.previewDamage(b,'player',move);assert.equal(p.defense,495);assert.equal(p.defensePassives.length,1);
});

test('sanctuary, STAB, resistance, physical wall and damage passive still apply after ignored corrections',()=>{
 const move={...strike,element:'light',ignore_attack_stage:true,ignore_attack_status:true},b=board(move),a=active(b),d=active(b,'enemy');a.base.element_1='light';d.base.element_1='earth';attach(a,'burn');a.stages.phy_atk=4;trait(d,'physical',.75,'conditional_damage_multiplier');go.installField(b,'player',battleEffects.get('field_sanctuary'));d.timedEffects.set('element_resistance_down_light',{definition:effects.get('element_resistance_down_light'),starts:1,expires:4});b.fields.enemy.set('fixture_wall',{definition:{battle_effect_group:'guard',guard_type:'phy_damage',damage_cut:50},starts:1,expires:4});const p=go.previewDamage(b,'player',move);assert.equal(p.attack,120);assert.equal(p.power,104);assert.equal(p.stab,1.25);assert.equal(p.effectiveness,2);assert.equal(p.damage,Math.max(1,go.roundHalfDown(p.afterEffectiveness*.5*.75)));
});

test('paralysis still determines action order while its attack SP penalty is ignored',()=>{
 const move={...strike,priority:0,attack_stat:'speed',ignore_attack_status:true},idle={...strike,skill_id:'fixture_other',priority:0,power:1},b=board(move);b.skills.set(idle.skill_id,idle);active(b,'enemy').base.skillIds=[idle.skill_id];active(b,'enemy').base.speed=300;attach(active(b),'paralysis');assert.equal(go.previewDamage(b,'player',move).attack,360);assert.equal(go.effectiveSpeed(b,'player'),180);const out=go.resolveTurn(b,{player:{type:'move',moveId:move.skill_id},enemy:{type:'move',moveId:idle.skill_id}});assert.deepEqual(Array.from(out.events.filter(e=>e.type==='move'),e=>e.side),['enemy','player']);assert.equal(active(b).statuses[0].definition.effect_id,'paralysis');
});
for(const id of ['paralysis','sleep'])test(id+' inability is not bypassed by any damage reference flag',()=>{
 const move={...strike,...bits(15)},b=board(move);attach(active(b),id);b.random=()=>0;const out=cast(b,move);assert.ok(out.events.some(e=>e.type==='action-failed'&&e.side==='player'));assert.equal(out.events.some(e=>e.type==='move'&&e.side==='player'),false);assert.equal(active(b).statuses.length,1);
});

test('ignored burn correction does not prevent turn-end damage or decrementing status lifetime',()=>{
 const move={...strike,ignore_attack_status:true},b=board(move),a=active(b);attach(a,'burn');const hp=a.hp,turns=a.statuses[0].turns;const expected=go.residualDamage(a,a.statuses[0].definition);cast(b,move);assert.equal(a.hp,hp-expected);assert.equal(a.statuses[0].turns,turns-1);assert.equal(go.statValue(a,'phy_atk'),60);
});

test('existing defense-exchange correction survives the virtual zero-stage and neutral-status calculation',()=>{
 const move={...strike,attack_stat:'phy_def',defense_stat:'sp_def',ignore_attack_stage:true,ignore_attack_status:true,ignore_defense_stage:true,ignore_defense_status:true},b=board(move),a=active(b),d=active(b,'enemy');a.stages.phy_def=2;d.stages.sp_def=-2;a.statExchange={phy_def:{value:500,reference:100}};d.statExchange={sp_def:{value:240,reference:120}};a.statuses.push({definition:{...effects.get('burn'),stat_modifier_target:'phy_def',stat_modifier_multiplier:.25},turns:5});const before=snap(b),p=go.previewDamage(b,'player',move);assert.equal(p.attack,900);assert.equal(p.defense,780);assert.equal(snap(b),before);
});

test('unset, blank and FALSE flags preserve the legacy calculation across all selected ability pairs',()=>{
 const b=board(),a=active(b),d=active(b,'enemy');a.stages.phy_atk=3;d.stages.sp_def=-2;attach(a,'burn');attach(d,'frostbite');for(const source of ['self','enemy'])for(const attack_stat of stats)for(const defense_stat of stats){const move={...strike,attack_stat_source:source,attack_stat,defense_stat},plain=go.calculateDamage(a,d,move,chart);for(const value of ['',false,'FALSE']){const p=go.calculateDamage(a,d,{...move,...Object.fromEntries(flags.map(field=>[field,value]))},chart);assert.equal(p.damage,plain.damage);assert.equal(p.attack,go.statValue(source==='self'?a:d,attack_stat,{opponent:source==='self'?d:a}));assert.equal(p.defense,go.statValue(d,defense_stat,{opponent:a}));}}
});

test('current form and transform profiles remain the base of ignored rank calculations',()=>{
 const species=get('masterIdLookup')(rows('species'),'species_id'),c=get('normalizeCharacter')(rows('character').find(row=>row.character_id==='character_040'),elements,species),forms=new Map(rows('form').map(get('geneOrderFormData.normalize')).map(f=>[f.form_id,f])),move={...strike,attack_stat_source:'enemy',attack_stat:'phy_def',defense_stat:'sp_def',ignore_attack_stage:true,ignore_defense_stage:true},b=board(move,{enemy:[c],forms}),d=active(b,'enemy');go.applyHPDamage(d,Math.ceil(d.maxHp*.6));assert.ok(d.form);d.stages.phy_def=4;d.stages.sp_def=-4;const p=go.previewDamage(b,'player',move);assert.equal(p.attack,go.battleBase(d).phy_def);assert.equal(p.defense,go.battleBase(d).sp_def);const copied=go.transformedFighter(active(b),d),q=go.calculateDamage(copied,d,{...move,attack_stat_source:'self'},chart);assert.equal(q.attack,go.battleBase(copied).phy_def);
});

test('AI prediction honors ignored enemy SP corrections without mutating the real state',()=>{
 const move={...strike,attack_stat_source:'enemy',attack_stat:'speed',ignore_attack_stage:true,ignore_attack_status:true,defense_stat:'phy_atk',ignore_defense_stage:true},b=board(move),d=active(b,'enemy');d.stages.speed=4;d.stages.phy_atk=-3;attach(d,'paralysis');const before=snap(b),view=ai.observe(b,'player',{revealFixedMoves:true}),predicted=go.previewDamage(view,'player',move),actual=go.previewDamage(b,'player',move);assert.equal(predicted.attack,450);assert.equal(predicted.defense,210);assert.equal(predicted.actualDamage,actual.actualDamage);ai.evaluate(view);assert.equal(snap(b),before);
});

for(const field of flags)for(const value of ['yes','1',1])test('invalid boolean '+field+'='+JSON.stringify(value)+' is rejected rather than enabled',()=>{
 const move={...strike,[field]:value},b=board(move),before=snap(b);assert.ok(contract.issues(move).some(e=>e.field===field));assert.throws(()=>go.calculateDamage(active(b),active(b,'enemy'),move,chart));assert.ok(go.checkAction(b,'player',{type:'move',moveId:move.skill_id}));assert.equal(snap(b),before);const normalized=get('normalizeSkill')(rawMove({[field]:value}),elements);assert.ok(contract.issues(normalized).some(e=>e.field===field));
});
for(const field of flags)test('normalizer accepts TRUE/FALSE, preserves missing=false and never activates '+field+' on legacy data',()=>{
 for(const [value,expected]of [[undefined,false],['',false],['FALSE',false],['false',false],[false,false],['TRUE',true],['true',true],[true,true]]){const move=get('normalizeSkill')(rawMove({[field]:value}),elements);assert.equal(move[field],expected);assert.equal(contract.issues(move).length,0);}assert.ok(contract.issues({...strike,category:'status',[field]:true}).some(e=>e.field===field));
});

for(const source of ['self','enemy'])test('server applies all ignore flags to '+source+' references and restores without extra private values',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:7041,captureFrames:true}),b=session.battle,move={...strike,attack_stat:'phy_atk',attack_stat_source:source,defense_stat:'sp_atk',...bits(15)},idle={...strike,skill_id:'fixture_idle',power:1,priority:-9};b.skills.set(move.skill_id,move);b.skills.set(idle.skill_id,idle);
 for(const side of ['player','enemy']){const f=active(b,side);f.base=base({character_id:f.base.character_id,name:f.base.name,phy_atk:side==='player'?120:210,sp_atk:side==='player'?240:330,skillIds:[move.skill_id,idle.skill_id]});f.form=null;f.transform=null;f.passive=null;f.passiveEffects=[];f.statuses=[];f.hp=f.maxHp=5000;f.stages.phy_atk=4;f.stages.sp_atk=-2;attach(f,'burn');attach(f,'frostbite');}
 const expected=go.previewDamage(b,'player',move),before=snap(b),rng=session.randomState();assert.equal(expected.attack,source==='self'?120:210);assert.equal(expected.defense,330);assert.throws(()=>session.resolveTurn({player:{type:'move',moveId:move.skill_id,ignore_attack_stage:false},enemy:{type:'move',moveId:idle.skill_id}}));assert.equal(snap(b),before);assert.deepEqual(session.randomState(),rng);
 let accepted;const resolve=session.resolveTurn;session.resolveTurn=actions=>(accepted=resolve(actions));const packets=[],flow=new BattleFlow(adapter,session,'fixture_ignore',(side,packet)=>packets.push({side,packet})),command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra});command('player','battle_ack');command('enemy','battle_ack');command('player','action',{action:{type:'move',moveId:move.skill_id}});command('enemy','action',{action:{type:'move',moveId:idle.skill_id}});assert.equal(flow.phase,'playback');assert.equal(accepted.events.find(e=>e.type==='move'&&e.side==='player').actualDamage,expected.actualDamage);flow.setPaused(true);const paused=snap(b);
 for(const side of ['player','enemy']){const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));for(const key of ['hp','maxHp','stats','phy_atk','sp_atk','base','passiveEffects'])assert.equal(Object.hasOwn(restored.state.opponent,key),false,key);const payload=JSON.stringify(restored);for(const key of [...flags,'seed','randomState','attack','defense'])assert.equal(payload.includes('"'+key+'":'),false,key);}
 assert.equal(snap(b),paused);flow.setPaused(false);assert.equal(session.history.length,1);assert.equal(active(b).stages.phy_atk,4);assert.equal(active(b,'enemy').stages.sp_atk,-2);
});

test('damage-only ignores leave rank-based and effective-SP power rule references untouched',()=>{
 const ranked={...strike,ignore_attack_stage:true,power_rule:'self_positive_stages'},b=board(ranked);active(b).stages.phy_atk=4;const p=go.previewDamage(b,'player',ranked);assert.equal(p.attack,120);assert.equal(p.power,120);
 const speed={...strike,attack_stat:'speed',ignore_attack_status:true,power_rule:'speed_advantage'},c=board(speed);active(c).base.speed=800;attach(active(c),'paralysis');const before=go.previewDamage(c,'player',speed);go.installField(c,'player',battleEffects.get('追い風'));const withField=go.previewDamage(c,'player',speed),ordinary=go.previewDamage(c,'player',{...speed,ignore_attack_status:false});assert.equal(before.attack,800);assert.equal(withField.attack,800);assert.equal(ordinary.attack,400);assert.equal(withField.power,ordinary.power);assert.notEqual(withField.power,before.power);
});
