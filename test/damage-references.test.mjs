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

for (const attack_type of ['physical','special']) {
  for (const source of ['self','enemy']) for (const stat of stats) test(`${attack_type} attack can use ${source} ${stat} with live-preview agreement`, () => {
    const move={...strike,attack_type,attack_stat:stat,attack_stat_source:source},b=board(move),owner=active(b,source==='self'?'player':'enemy');
    const before=snap(b),p=go.previewDamage(b,'player',move);
    assert.equal(p.attack,go.statValue(owner,stat,{opponent:active(b,source==='self'?'enemy':'player')}));
    assert.equal(p.defense,active(b,'enemy').base[attack_type==='physical'?'phy_def':'sp_def']);
    assert.equal(snap(b),before);const target=active(b,'enemy'),hp=target.hp;cast(b,move);assert.equal(hp-target.hp,p.actualDamage);
  });
  for (const stat of stats) test(`${attack_type} attack can independently use defender ${stat}`, () => {
    const move={...strike,attack_type,defense_stat:stat},b=board(move),p=go.previewDamage(b,'player',move);
    assert.equal(p.attack,active(b).base[attack_type==='physical'?'phy_atk':'sp_atk']);assert.equal(p.defense,active(b,'enemy').base[stat]);
    const hp=active(b,'enemy').hp;cast(b,move);assert.equal(hp-active(b,'enemy').hp,p.actualDamage);
  });
}

test('missing, empty and explicit defaults preserve both legacy categories and attackStat modifier input',()=>{
  for(const attack_type of ['physical','special']){
    const move={...strike,attack_type},b=board(move),a=active(b),d=active(b,'enemy'),legacy=go.calculateDamage(a,d,move,chart);
    const blank=go.calculateDamage(a,d,{...move,attack_stat:'',attack_stat_source:'',defense_stat:''},chart);
    assert.equal(blank.damage,legacy.damage);assert.equal(blank.attack,legacy.attack);assert.equal(blank.defense,legacy.defense);
    const explicit=go.calculateDamage(a,d,{...move,attack_stat:attack_type==='physical'?'phy_atk':'sp_atk',attack_stat_source:'self',defense_stat:attack_type==='physical'?'phy_def':'sp_def'},chart);
    assert.equal(explicit.damage,legacy.damage);assert.equal(go.calculateDamage(a,d,move,chart,{attackStat:'phy_def'}).attack,a.base.phy_def);
  }
});

test('all unchanged formal attack references retain the previous damage formula and rounding',()=>{
  let checked=0;
  for(const formal of skills.values())if(formal.category==='attack'&&formal.power>0&&['physical','special'].includes(formal.attack_type)){
    const move={...formal,power_rule:'none',battle_effect1:'none',battle_effect2:'none'},b=board(move),a=active(b),d=active(b,'enemy');
    const owner=move.attack_stat_source==='enemy'?d:a,opponent=owner===a?d:a;
    const p=go.calculateDamage(a,d,move,chart),attack=go.statValue(owner,move.attack_stat||(move.attack_type==='physical'?'phy_atk':'sp_atk'),{opponent}),defense=go.statValue(d,move.defense_stat||(move.attack_type==='physical'?'phy_def':'sp_def'),{opponent:a});
    assert.equal(p.attack,attack,formal.skill_id+' attack owner');assert.equal(p.defense,defense,formal.skill_id+' defense reference');
    const baseDamage=Math.floor(22*move.power*attack/(50*defense))+2,stab=go.roundHalfDown(baseDamage*go.sameElementBonusForMove(a,move)),affinity=go.moveWeaknessMultiplier(d,move,chart);
    assert.equal(p.damage,affinity===0?0:Math.max(1,go.roundHalfDown(Math.floor(stab*affinity))),formal.skill_id);checked++;
  }
  assert.ok(checked>50);
});

for(const source of ['self','enemy']) for(const [stat,status] of [['phy_atk','burn'],['sp_atk','frostbite'],['speed','paralysis']]) test(`${source} ${stat} uses only its owner's rank, status and stat passive`,()=>{
  const move={...strike,attack_stat_source:source,attack_stat:stat},b=board(move),owner=active(b,source==='self'?'player':'enemy'),other=active(b,source==='self'?'enemy':'player'),baseBefore=snap(owner.base);owner.stages[stat]=2;other.stages[stat]=-4;attach(owner,status);trait(owner,{phy_atk:'pa',sp_atk:'sa',speed:'sp'}[stat],1.5);trait(other,{phy_atk:'pa',sp_atk:'sa',speed:'sp'}[stat],3);
  const p=go.previewDamage(b,'player',move);assert.equal(p.attack,go.statValue(owner,stat,{opponent:other}));assert.equal(p.attack,Math.floor(owner.base[stat]*2*.5*1.5));assert.equal(snap(owner.base),baseBefore);
});

test('defense can use ranked, status-modified and passive-modified SA without changing physical classification',()=>{
  const move={...strike,attack_stat:'phy_def',defense_stat:'sp_atk'},b=board(move),target=active(b,'enemy');target.stages.sp_atk=2;attach(target,'frostbite');trait(target,'sa',2);
  const p=go.previewDamage(b,'player',move);assert.equal(p.attack,180);assert.equal(p.defense,660);assert.equal(move.attack_type,'physical');
});

test('burn applies to selected PA rather than all physical moves; frostbite applies to selected SA rather than all special moves',()=>{
  const b=board(),a=active(b),d=active(b,'enemy');attach(a,'burn');attach(a,'frostbite');
  assert.equal(go.calculateDamage(a,d,{...strike,attack_type:'physical',attack_stat:'phy_def'},chart).attack,180);
  assert.equal(go.calculateDamage(a,d,{...strike,attack_type:'special',attack_stat:'speed'},chart).attack,360);
  assert.equal(go.calculateDamage(a,d,{...strike,attack_type:'special',attack_stat:'phy_atk'},chart).attack,60);
  assert.equal(go.calculateDamage(a,d,{...strike,attack_type:'physical',attack_stat:'sp_atk'},chart).attack,120);
});

test('physical and special walls follow attack_type independently of borrowed attack and chosen defense',()=>{
  const b=board(),a=active(b),d=active(b,'enemy');const field={id:'fixture_wall',starts:1,expires:4,definition:{battle_effect_group:'guard',guard_type:'phy_damage',damage_cut:50}};
  for(const attack_type of ['physical','special']){const move={...strike,attack_type,attack_stat:'sp_def',attack_stat_source:'enemy',defense_stat:'phy_atk'},normal=go.calculateDamage(a,d,move,chart),guarded=go.calculateDamage(a,d,move,chart,{targetFields:[field],turn:1});assert.equal(guarded.damage,attack_type==='physical'?Math.max(1,go.roundHalfDown(normal.afterEffectiveness*.5)):normal.damage);}
});

test('STAB and element power belong to the move user while borrowed stat passives belong to the target',()=>{
  const move={...strike,element:'fire',attack_stat:'phy_def',attack_stat_source:'enemy'},b=board(move),a=active(b),d=active(b,'enemy');a.base.element_1='fire';d.base.element_1='water';trait(a,'fire',1.5,'element_power_multiplier');trait(d,'fire',3,'element_power_multiplier');const p=go.previewDamage(b,'player',move);assert.equal(p.power,120);assert.equal(p.stab,1.25);assert.equal(p.attack,d.base.phy_def);
});

test('borrowed passive activation is logged on its owner and the same numerator/denominator passive is activated once',()=>{
  const move={...strike,attack_stat:'phy_def',attack_stat_source:'enemy',defense_stat:'phy_def'},b=board(move),d=active(b,'enemy');trait(d,'pd',2);const p=go.previewDamage(b,'player',move);assert.equal(p.attack,540);assert.equal(p.defense,540);const out=cast(b,move),logs=out.events.filter(e=>e.type==='passive'&&e.passive==='fixture_trait');assert.equal(logs.length,1);assert.equal(logs[0].side,'enemy');assert.equal(logs[0].actor,d.base.name);
});

test('SP reference keeps the established attack_stat behavior without adding tailwind action-order scaling',()=>{
  const move={...strike,attack_stat:'speed',attack_stat_source:'enemy',defense_stat:'speed'},b=board(move),before=go.previewDamage(b,'player',move);go.installField(b,'player',battleEffects.get('追い風'),[]);go.installField(b,'enemy',battleEffects.get('追い風'),[]);const after=go.previewDamage(b,'player',move);assert.equal(after.attack,before.attack);assert.equal(after.defense,before.defense);assert.equal(after.actualDamage,before.actualDamage);
});

test('current form and copied transform stats are read dynamically without changing master values',()=>{
  const species=get('masterIdLookup')(rows('species'),'species_id'),character=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),forms=new Map(rows('form').map(get('geneOrderFormData.normalize')).map(f=>[f.form_id,f])),move={...strike,attack_stat_source:'enemy',attack_stat:'phy_def',defense_stat:'sp_atk'};
  const b=board(move,{enemy:[character],forms}),d=active(b,'enemy'),original=snap(d.base);go.applyHPDamage(d,Math.ceil(d.maxHp*.6));assert.ok(d.form);const p=go.previewDamage(b,'player',move);assert.equal(p.attack,go.statValue(d,'phy_def',{opponent:active(b)}));assert.equal(p.defense,go.statValue(d,'sp_atk',{opponent:active(b)}));assert.equal(snap(d.base),original);
  const ordinary=board(move),transformed=go.transformedFighter(active(ordinary),active(ordinary,'enemy'));assert.ok(transformed.transform);assert.equal(go.calculateDamage(transformed,active(ordinary,'enemy'),{...move,attack_stat_source:'self'},chart).attack,go.statValue(transformed,'phy_def',{opponent:active(ordinary,'enemy')}));
});

test('AI observations use the same reference calculation and prediction never changes authoritative fighters',()=>{
  const move={...strike,attack_stat_source:'enemy',attack_stat:'speed',defense_stat:'phy_atk'},b=board(move);active(b,'enemy').stages.speed=2;const before=snap(b),view=ai.observe(b,'player',{revealFixedMoves:true}),predicted=go.previewDamage(view,'player',move),actual=go.previewDamage(b,'player',move);assert.equal(predicted.attack,actual.attack);assert.equal(predicted.defense,actual.defense);assert.equal(predicted.actualDamage,actual.actualDamage);ai.evaluate(view);assert.equal(snap(b),before);
});

for(const patch of [{attack_stat:'hp'},{attack_stat_source:'opponent'},{defense_stat:'hp'},{defense_stat:'unknown'},{category:'status',defense_stat:'phy_def'},{category:'status',attack_stat_source:'enemy'}]) test('invalid reference is rejected: '+JSON.stringify(patch),()=>{
  const move={...strike,...patch},b=board(move),before=snap(b);assert.ok(contract.issues(move).length);assert.ok(go.moveAvailability(move,{effects,battleEffects,powerRules,effectiveness:chart}).issues.length);assert.ok(go.checkAction(b,'player',{type:'move',moveId:move.skill_id}));assert.equal(snap(b),before);if(move.category==='attack')assert.throws(()=>go.calculateDamage(active(b),active(b,'enemy'),move,chart));
});

test('raw normalizer treats legacy and blank references as defaults and preserves explicit choices',()=>{
 const original=rows('skill').find(r=>r.skill_id==='skill_033');for(const raw of [{...original,attack_stat_source:undefined,defense_stat:undefined},{...original,attack_stat_source:'',defense_stat:''}]){const normalized=get('normalizeSkill')(raw,elements);assert.equal(normalized.attack_stat_source,'self');assert.equal(normalized.defense_stat,'');assert.equal(normalized.attack_stat,original.attack_stat);}
 const normalized=get('normalizeSkill')({...original,attack_stat_source:'enemy',defense_stat:'speed'},elements);assert.equal(normalized.attack_stat_source,'enemy');assert.equal(normalized.defense_stat,'speed');
});

test('incoming damage passive remains classified by physical/special rather than selected stats',()=>{
 const b=board(),d=active(b,'enemy');trait(d,'physical',.5,'conditional_damage_multiplier');for(const attack_type of ['physical','special']){const move={...strike,attack_type,attack_stat:'speed',attack_stat_source:'enemy',defense_stat:'sp_atk'},p=go.calculateDamage(active(b),d,move,chart);assert.equal(p.damage,go.roundHalfDown(p.afterEffectiveness*(attack_type==='physical'?.5:1)));}
});

for(const source of ['self','enemy'])test('server resolves '+source+' references and restores public state without disclosing numeric opponent stats',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:7041,captureFrames:true}),b=session.battle,move={...strike,attack_stat:'speed',attack_stat_source:source,defense_stat:'phy_atk'},idle={...strike,skill_id:'fixture_idle',power:1,priority:-9};b.skills.set(move.skill_id,move);b.skills.set(idle.skill_id,idle);
 for(const side of ['player','enemy']){const f=active(b,side);f.base={...base({character_id:f.base.character_id,name:f.base.name}),skillIds:[move.skill_id,idle.skill_id]};f.form=null;f.transform=null;f.passive=null;f.passiveEffects=[];f.statuses=[];f.hp=f.maxHp=5000;f.stages.speed=side==='player'?1:2;}
 const expected=go.previewDamage(b,'player',move),before=active(b,'enemy').hp,rng=session.randomState();assert.throws(()=>session.resolveTurn({player:{type:'move',moveId:move.skill_id,attack_stat:'hp'},enemy:{type:'move',moveId:idle.skill_id}}));assert.deepEqual(session.randomState(),rng);
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_references',(side,packet)=>packets.push({side,packet})),command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra});command('player','battle_ack');command('enemy','battle_ack');command('player','action',{action:{type:'move',moveId:move.skill_id}});command('enemy','action',{action:{type:'move',moveId:idle.skill_id}});assert.equal(flow.phase,'playback');assert.equal(before-active(b,'enemy').hp,expected.actualDamage);flow.setPaused(true);
 for(const side of ['player','enemy']){const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));for(const key of ['hp','maxHp','stats','phy_atk','phy_def','sp_atk','sp_def','speed','base','passiveEffects'])assert.equal(Object.hasOwn(restored.state.opponent,key),false,key);for(const event of packets.flatMap(entry=>entry.packet.events??[]))for(const key of ['attack','defense','attackStatSource','attackStat','defenseStat'])assert.equal(Object.hasOwn(event,key),false,key);}
});

for(const source of ['self','enemy'])for(const stat of stats)test(`${source} negative ${stat} rank is read from the selected owner only`,()=>{
 const move={...strike,attack_stat_source:source,attack_stat:stat},b=board(move),owner=active(b,source==='self'?'player':'enemy'),other=active(b,source==='self'?'enemy':'player');owner.stages[stat]=-2;other.stages[stat]=4;const before=snap([owner.base,other.base]),p=go.previewDamage(b,'player',move);assert.equal(p.attack,Math.floor(owner.base[stat]/2));assert.equal(snap([owner.base,other.base]),before);
});
