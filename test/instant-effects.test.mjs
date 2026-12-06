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
const attachTrait=(f,type,target='all')=>{const p=gp.normalize({passive_id:'fixture',name:'fixture',passive_type1:type,target_id1:target,value1:'1'},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;};

test('formal instant definitions retain their behavior and valid skill references under current schema',()=>{
 assert.equal(rows('effect')[0]&&Object.keys(rows('effect')[0]).length,17);
 for(const id of ['status_cure_all',...cureIds.map(id=>'status_cure_'+id),'clear_debuff','clear_stat_stages','en_set']){
  const definition=effects.get(id);assert.ok(definition);assert.ok(go.effectKind(definition));assert.deepEqual([...contract.issues(definition,[...effects.values()])],[]);
  for(const m of skills.values())for(const slot of go.moveEffects(m).filter(slot=>slot.id===id)){
    assert.equal(slot.table,'effects');assert.ok(['self','enemy'].includes(slot.target),m.skill_id);assert.ok(Number.isFinite(slot.chance)&&slot.chance>=0&&slot.chance<=100,m.skill_id);assert.ok(contract.spec(effects.get(slot.id)),m.skill_id);
  }
 }
});
for(const id of cureIds)for(const target of ['self','enemy'])test('cures '+id+' only, restores modifiers, target='+target,()=>{
 const m=move('status_cure_'+id,target),b=makeMove(m),f=active(b,target==='self'?'player':'enemy');
 attach(f,id);attach(f,id==='poison'?'burn':'poison');const other=f.statuses[1],stageBefore=snap(f.stages);
 const before=go.previewInstantEffect(f,effects.get('status_cure_'+id));assert.equal(before.removed.length,1);assert.equal(before.fighter.statuses.length,1);assert.equal(f.statuses.length,2);
 if(target==='self'&&id==='sleep'){
  f.statuses=f.statuses.filter(status=>status.definition.effect_id!=='sleep');
  Object.assign(m,{effect1:'sleep',effect_target1:'self',effect2:'status_cure_sleep',effect_target2:'self',effect_chance2:100});
 }
 const result=cast(b,m);assert.equal(f.statuses.some(s=>s.definition.effect_id===id),false);assert.equal(f.statuses.length,1);assert.equal(f.statuses[0].definition.effect_id,other.definition.effect_id);assert.equal(snap(f.stages),stageBefore);
 assert.equal(go.statValue(f,'phy_atk'),Math.floor(f.base.phy_atk*(other.definition.stat_modifier_target==='phy_atk'?.5:1)));
 const event=result.events.find(e=>e.type==='status-cured');assert.equal(event.removed[0].id,id);assert.match(get('describeGeneOrderEvent')(event),/解除/);
});
test('all-status cure removes independent conditions but preserves bind, timed effects, fields and ranks',()=>{
 const m=move('status_cure_all','enemy'),b=makeMove(m),f=active(b,'enemy');for(const id of cureIds)attach(f,id);
 f.stages.phy_atk=2;f.bind={source:active(b),definition:effects.get('bind'),turns:3};f.timedEffects.set('fixture',{definition:effects.get('en_charge_zero'),starts:1,expires:4});go.installField(b,'enemy',defenses.get('追い風'));
 const result=cast(b,m);assert.equal(f.statuses.length,0);assert.equal(f.stages.phy_atk,2);assert.ok(f.bind);assert.equal(f.timedEffects.size,1);assert.equal(go.fieldEffectsForSide(b,'enemy').size,1);assert.equal(result.events.find(e=>e.type==='status-cured').removed.length,5);assert.equal(go.actionFailureChance(f),0);assert.equal(go.statValue(f,'sp_atk'),f.base.sp_atk);
});
test('no matching condition means no cure event, no extra RNG, and no mutation of other statuses',()=>{
 const m=move('status_cure_sleep'),b=makeMove(m);attach(active(b),'burn');const before=active(b).statuses[0];let calls=0;b.random=()=>{calls++;return .99};const result=cast(b,m);assert.equal(result.events.some(e=>e.type==='status-cured'),false);assert.equal(active(b).statuses[0],before);assert.equal(calls,0);
});
test('a faster cure of sleep lets the patient execute its reserved move without resetting turns',()=>{
 const m=move('status_cure_sleep','enemy'),hit={...strike,skill_id:'enemy_hit',cost:0},b=make({moves:[m,hit],enemy:[base({hp:2000,speed:20,skillIds:[hit.skill_id]})]});attach(active(b,'enemy'),'sleep');
 const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(hit.skill_id)});assert.ok(out.events.some(e=>e.type==='move'&&e.side==='enemy'));assert.ok(out.events.findIndex(e=>e.type==='status-cured')<out.events.findIndex(e=>e.type==='move'&&e.side==='enemy'));
});
for(const [group,mode]of [['clear_buff','positive'],['clear_debuff','negative'],['clear_stat_stages','all']])for(const stat of ['all',...stats])test(group+' targets '+stat+' directly and bypasses inversion/immunity',()=>{
 const m=move(group,'enemy'),b=makeMove(m);addEffect(b,group,{target_stat:stat});const f=active(b,'enemy');Object.assign(f.stages,{phy_atk:3,phy_def:-2,sp_atk:0,sp_def:6,speed:-6});attachTrait(f,'stat_stage_change_invert');
 const original=[...stats.map(s=>f.stages[s])],projection=go.previewInstantEffect(f,b.effects.get(group)),before=snap(f);
 go.previewInstantEffect(f,b.effects.get(group));assert.equal(snap(f),before);
 const out=cast(b,m);for(const [i,key]of stats.entries()){const selected=stat==='all'||stat===key,should=selected&&(mode==='all'||mode==='positive'&&original[i]>0||mode==='negative'&&original[i]<0);assert.equal(f.stages[key],should?0:original[i]);assert.equal(f.stages[key],projection.fighter.stages[key]);}
 assert.equal(out.events.some(e=>e.type==='passive'&&e.phase==='before-stage-change'),false);
 for(const e of out.events.filter(e=>e.type==='stage')){assert.equal(e.direct,true);assert.equal(e.stage,0);}
 attachTrait(f,'debuff_immunity');Object.assign(f.stages,{phy_atk:3,phy_def:-2});const p=go.previewInstantEffect(f,b.effects.get(group));cast(b,m);for(const key of stats)assert.equal(f.stages[key],p.fighter.stages[key]);
});
test('legacy clear_buff target none still clears every positive stage and leaves negatives',()=>{
 const m=move('clear_buff'),b=makeMove(m),f=active(b);Object.assign(f.stages,{phy_atk:2,phy_def:-3,sp_atk:1});cast(b,m);assert.equal(f.stages.phy_atk,0);assert.equal(f.stages.phy_def,-3);assert.equal(f.stages.sp_atk,0);
});
for(const target of ['self','enemy'])for(const value of [0,1,4,7])test('sets EN='+value+' for '+target+' without recovery/drain semantics',()=>{
 const m=move('en_set',target,{cost:1}),b=makeMove(m),f=active(b,target==='self'?'player':'enemy');active(b).energy=7;f.energy=target==='self'?7:3;addEffect(b,'en_set',{damage_value:value});
 const before=snap(b),preview=go.previewDamage(b,'player',m);assert.equal(snap(b),before);assert.equal((target==='self'?preview.actorAfter:preview.targetAfter).energy,value);
 const out=cast(b,m);assert.equal(f.energy,value);const event=out.events.find(e=>e.type==='energy-set');assert.equal(event.energy,value);assert.equal(out.events.some(e=>e.type==='effect-energy'||e.type==='en-drain'),false);
});
test('EN set occurs after payment, then natural recovery follows existing order',()=>{
 const m=move('en_set'),b=makeMove(m,{player:[base({energy_charge:2,skillIds:[m.skill_id]})]});active(b).energy=1;cast(b,m);assert.equal(active(b).energy,2);
});
test('faster EN set invalidates a previously selected enemy move without paying its cost',()=>{
 const m=move('en_set','enemy'),hit={...strike,cost:2},b=make({moves:[m,hit],enemy:[base({hp:2000,speed:1,skillIds:[hit.skill_id]})]});active(b,'enemy').energy=2;
 const out=go.resolveTurn(b,{player:use(m.skill_id),enemy:use(hit.skill_id)});assert.equal(active(b,'enemy').energy,0);assert.ok(out.events.some(e=>e.type==='insufficient-energy'));assert.equal(out.events.some(e=>e.type==='move'&&e.side==='enemy'),false);
});
for(const [id,patch]of [['status_cure_all',{target_stat:'not_a_status'}],['status_cure_all',{damage_value:1}],['status_cure_all',{turn:1}],['clear_debuff',{target_stat:'hp'}],['clear_stat_stages',{damage_value:1}],['en_set',{damage_value:-1}],['en_set',{damage_value:8}],['en_set',{damage_value:1.5}],['en_set',{target_stat:'hp'}],['en_set',{turn:1}]])test('rejects invalid configuration '+id+' '+JSON.stringify(patch),()=>{
 const m=move(id),b=makeMove(m),definition=addEffect(b,id,patch);assert.ok(contract.issues(definition,[...b.effects.values()]).length>0);assert.ok(go.moveAvailability(m,b).issues.length>0);
});
test('effect chance, attack avoidance/immunity/decoy and hostile status immunity follow existing gates',()=>{
 for(const protection of ['chance','dodge','immune','decoy','passive']){
  const m=move('en_set','enemy',{category:protection==='passive'?'status':'attack',attack_type:'physical',power:20,element:protection==='immune'?'earth':'none',effect_chance1:protection==='chance'?0:100});
  const b=makeMove(m,{enemy:[base({hp:2000,element_1:protection==='immune'?'wind':'none'})]}),f=active(b,'enemy');f.energy=4;
  if(protection==='dodge')f.dodgeActive=true;if(protection==='decoy')f.decoy={hp:1000,maxHp:1000};if(protection==='passive')attachTrait(f,'hostile_status_move_immunity','none');
  const preview=go.previewDamage(b,'player',m),out=cast(b,m);assert.equal(f.energy,4,protection);assert.equal(out.events.some(e=>e.type==='energy-set'),false,protection);assert.equal(preview.targetAfter?.energy??4,4,protection);
 }
});
test('enemy caster and guaranteed duplicate slots work through common effects',()=>{
 const m=move('clear_stat_stages','enemy',{effect2:'status_cure_all',effect_target2:'enemy',effect_chance2:100,effect3:'en_set',effect_target3:'enemy',effect_chance3:100}),b=makeMove(m);active(b,'enemy').base.skillIds=[m.skill_id];active(b).stages.speed=4;attach(active(b),'burn');const out=cast(b,m,'enemy');assert.equal(active(b).statuses.length,0);assert.equal(active(b).stages.speed,0);assert.equal(active(b).energy,0);assert.ok(out.events.some(e=>e.type==='status-cured'&&e.side==='player'));
});
test('preview and AI use the same pure effect projection, with no state/RNG mutation',()=>{
 const m=move('status_cure_all'),b=makeMove(m);attach(active(b),'burn');attach(active(b),'poison');let calls=0;b.random=()=>{calls++;return .99};const before=snap(b);const p=go.previewDamage(b,'player',m);const board=ai.observe(b,'player',{revealFixedMoves:true});const scored=ai.evaluate(board).find(c=>c.action.moveId===m.skill_id);assert.ok(scored);assert.ok(Number.isFinite(scored.score));assert.equal(snap(b),before);assert.equal(calls,0);assert.equal(p.actorAfter.statuses.length,0);cast(b,m);assert.equal(active(b).statuses.length,p.actorAfter.statuses.length);
});
test('AI values curing own poison/burn and clearing own negative stages, with zero benefit for no-op cure',()=>{
 for(const [id,setup]of [['status_cure_all',f=>{attach(f,'poison');attach(f,'burn')}],['clear_debuff',f=>{f.stages.phy_atk=-3}],['en_set',f=>{f.energy=0}]]){
  const m=move(id),b=makeMove(m);if(id==='en_set')addEffect(b,id,{damage_value:7});const score=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id).score;const before=score();setup(active(b));assert.ok(score()>before,id);
 }
});


test('old EN recovery and new EN set preserve slot order in preview and actual execution',()=>{
 for(const order of [['en_set','bf_heal_en'],['bf_heal_en','en_set']]){
  const m=move(order[0],'self',{cost:1,effect2:order[1],effect_target2:'self',effect_chance2:100}),b=makeMove(m);active(b).energy=3;addEffect(b,'en_set',{damage_value:4});const p=go.previewDamage(b,'player',m);cast(b,m);assert.equal(active(b).energy,p.actorAfter.energy);assert.equal(active(b).energy,order[0]==='en_set'?5:4);
 }
});
test('status application then cure and cure then application preserve effect slot order',()=>{
 for(const order of [['burn','status_cure_all'],['status_cure_all','burn']]){
  const m=move(order[0],'enemy',{effect2:order[1],effect_target2:'enemy',effect_chance2:100}),b=makeMove(m);const p=go.previewDamage(b,'player',m);cast(b,m);assert.equal(active(b,'enemy').statuses.length,p.targetAfter.statuses.length);assert.equal(active(b,'enemy').statuses.length,order[0]==='burn'?0:1);
 }
});
test('all-zero rank clear is a no-op, preserves base abilities and does not activate stage passives',()=>{
 const m=move('clear_stat_stages'),b=makeMove(m),f=active(b);const before=snap(f.base);const out=cast(b,m);assert.equal(snap(f.base),before);assert.equal(out.events.some(e=>e.type==='stage'||e.type==='passive'),false);
});


test('server-authoritative turn, frame projection and reconnect restore include instant effects without secret fields',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs');const {BattleFlow}=await import('../server/battle-flow.mjs');const adapter=loadBattleAdapter(),roster=adapter.eligibleCharacterIds();
 const session=adapter.createBattle({player:roster.slice(0,3),enemy:roster.slice(3,6),seed:83121,captureFrames:true}),battle=session.battle;
 const m=move('status_cure_all','enemy',{skill_id:'fixture_network_instant',priority:9,effect2:'clear_stat_stages',effect_target2:'enemy',effect_chance2:100,effect3:'en_set',effect_target3:'enemy',effect_chance3:100});
 battle.skills=new Map(battle.skills);battle.skills.set(m.skill_id,m);
 for(const side of ['player','enemy']){const f=battle.teams[side][battle.active[side]];f.base={...f.base,skillIds:[m.skill_id,'skill_000'],energy_charge:0,regen_value:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.stages={phy_atk:0,phy_def:0,sp_atk:0,sp_def:0,speed:0};f.energy=4;}
 const patient=battle.teams.enemy[battle.active.enemy];patient.stages.sp_def=-3;patient.statuses.push({definition:battle.effects.get('burn'),turns:3});
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_battle',(side,packet)=>packets.push({side,packet}));const command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:battle.turn,...extra});
 command('player','battle_ack');command('enemy','battle_ack');command('player','action',{action:use(m.skill_id)});assert.equal(patient.statuses.length,1);command('enemy','action',{action:use('skill_000')});
 assert.equal(flow.phase,'playback');assert.equal(patient.statuses.length,0);assert.equal(patient.stages.sp_def,0);assert.equal(patient.energy,0);
 for(const side of ['player','enemy']){
  const restored=flow.restore(side);assert.deepEqual(restored.state,adapter.initialView(session,side));assert.equal(restored.ackRequired,true);const opposition=restored.state.opponent;
  for(const field of ['hp','maxHp','energy','stats','skillIds','seed'])assert.equal(Object.hasOwn(opposition,field),false,field);
  const packet=packets.find(p=>p.side===side&&p.packet.type==='battle_update').packet;
  const cure=packet.events.find(e=>e.type==='status-cured'),fixed=packet.events.find(e=>e.type==='energy-set');assert.match(cure.text,/解除/);assert.ok(fixed);for(const key of ['energy','before','delta','seed','removed'])assert.equal(Object.hasOwn(fixed,key),false,key);
  assert.equal(fixed.text.includes('0'),false);assert.equal(JSON.stringify(packet).includes('randomState'),false);
 }
 command('player','battle_ack');command('enemy','battle_ack');assert.equal(flow.phase,'choice');assert.equal(battle.turn,2);
});


test('formal data validation reports invalid instant targets and EN settings',()=>{
 const files={characters:'character',passives:'passive',skills:'skill',passiveTypes:'passive_type',forms:'form',effects:'effect',battleEffects:'battle_effect',powerRules:'power_rule',elements:'element',effectiveness:'element_effectiveness',species:'species',animations:'animation'};
 const tables=Object.fromEntries(Object.entries(files).map(([key,file])=>[key,rows(file)]));const validate=get('validateGeneOrderData');
 const ids=['status_cure_all','clear_debuff','en_set'];for(const id of ids)assert.equal(validate(tables,()=>true).some(issue=>issue.id===id),false);
 for(const [id,patch]of [['status_cure_all',{target_stat:'bad_status'}],['clear_debuff',{target_stat:'hp'}],['en_set',{damage_value:'8'}]]){
  const changed={...tables,effects:tables.effects.map(row=>row.effect_id===id?{...row,...patch}:row)};assert.ok(validate(changed,()=>true).some(issue=>issue.id===id),id);
 }
});
