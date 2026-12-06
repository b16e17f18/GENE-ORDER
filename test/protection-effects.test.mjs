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


const protections=get('geneOrderProtectionEffects');
function board(moves){return make({moves,player:[base({hp:2000,skillIds:moves.map(m=>m.skill_id)}),base({character_id:'reserve'})],enemy:[base({character_id:'other',name:'Other',hp:2000,skillIds:moves.map(m=>m.skill_id)}),base({character_id:'other_reserve'})]});}
function ward(f,id,turn=1,patch={}){const d={...effects.get(id),...patch},p=go.previewProtectionEffect(f,d,turn);f.timedEffects=p.fighter.timedEffects;return p;}
function ranked(id,stat,delta,target='self'){return move(id,target,{skill_id:'rank_'+stat+'_'+delta+'_'+target,effect1:delta>0?'bf_'+({phy_atk:'pa',phy_def:'pd',sp_atk:'sa',sp_def:'sd',speed:'sp'})[stat]+'_up1':'bf_'+({phy_atk:'pa',phy_def:'pd',sp_atk:'sa',sp_def:'sd',speed:'sp'})[stat]+'_down1'});}

test('protection definitions and formal references validate and preserve all first-A definitions',()=>{
 for(const id of ['status_prevent_all',...cureIds.map(id=>'status_prevent_'+id),'stat_protect_down','stat_protect_up','stat_protect_all']){const d=effects.get(id);assert.ok(protections.spec(d));assert.equal(protections.issues(d,[...effects.values()]).length,0);for(const m of skills.values())for(const slot of go.moveEffects(m).filter(slot=>slot.id===id)){assert.equal(slot.table,'effects');assert.ok(['self','enemy'].includes(slot.target),m.skill_id);assert.ok(Number.isFinite(slot.chance)&&slot.chance>=0&&slot.chance<=100,m.skill_id);assert.ok(protections.spec(effects.get(slot.id)),m.skill_id);}}
 for(const id of ['status_cure_all','clear_debuff','clear_stat_stages','en_set'])assert.ok(go.effectKind(effects.get(id)));
});
for(const guard of ['all',...cureIds])for(const status of cureIds)test('status prevention '+guard+' vs '+status,()=>{
 const give=move(status,'enemy'),b=board([give]),f=active(b,'enemy');ward(f,'status_prevent_'+guard);const out=cast(b,give);const prevented=guard==='all'||guard===status;
 assert.equal(f.statuses.some(s=>s.definition.effect_id===status),!prevented);assert.equal(out.events.some(e=>e.type==='status-prevented'),prevented);
});
test('status ward applies to self-origin statuses as well as opponent skills',()=>{
 const give=move('burn','self'),b=board([give]);ward(active(b),'status_prevent_all');cast(b,give);assert.equal(active(b).statuses.length,0);
});
test('prevention keeps existing poison/burn modifiers and damage, and blocks duration refresh',()=>{
 const give=move('burn','enemy'),b=board([give]),f=active(b,'enemy');attach(f,'burn',2);ward(f,'status_prevent_burn');const hp=f.hp;const out=cast(b,give);assert.equal(f.statuses.length,1);assert.equal(f.statuses[0].turns,1);assert.equal(go.statValue(f,'phy_atk'),f.base.phy_atk*.5);assert.equal(hp-f.hp,Math.round(f.maxHp*effects.get('burn').damage_value/100));assert.ok(out.events.some(e=>e.type==='status-prevented'));
});
test('status ward does not replace innate immunity or grant status-damage immunity',()=>{
 const give=move('poison','enemy'),b=board([give]),f=active(b,'enemy');attachTrait(f,'status_immunity','poison');ward(f,'status_prevent_all');const out=cast(b,give);assert.ok(out.events.some(e=>e.type==='passive'));assert.equal(out.events.some(e=>e.type==='status-prevented'),false);assert.equal(f.statuses.length,0);
 attach(f,'poison');assert.ok(go.residualDamage(f,effects.get('poison'))>0);
});
test('contact passive status application uses the same prevention gate',()=>{
 const hit={...strike,cost:0},b=board([hit]);attachTrait(active(b,'enemy'),'on_hit_inflict_status','poison','physical');ward(active(b),'status_prevent_poison');const out=cast(b,hit);assert.equal(active(b).statuses.length,0);assert.ok(out.events.some(e=>e.type==='status-prevented'));
});
for(const [id,sign]of [['stat_protect_down',-1],['stat_protect_up',1],['stat_protect_all',0]])for(const stat of ['all',...stats])test(id+' protects '+stat+' independently for both signs',()=>{
 const b=board([strike]),f=active(b);ward(f,id,1,{target_stat:stat});
 for(const key of stats)for(const delta of [-2,0,2]){const before=go.previewStageChange(f,key,delta,{source:active(b,'enemy')});const blocked=(stat==='all'||stat===key)&&delta!==0&&(sign===0||Math.sign(delta)===sign);assert.equal(before.applied,blocked?0:delta,key+'/'+delta);assert.equal(!!before.protection,blocked);}
});
for(const source of ['self','enemy','both'])for(const origin of ['self','enemy'])test('change_source='+source+' origin='+origin+' is honored by skills',()=>{
 const m=ranked('bf_pa_up1','phy_atk',1,origin==='self'?'self':'enemy'),b=board([m]),patient=origin==='self'?active(b):active(b,'enemy');ward(patient,'stat_protect_all',1,{change_source:source});
 const out=cast(b,m);assert.equal(patient.stages.phy_atk,source==='both'||source===origin?0:1);assert.equal(out.events.some(e=>e.type==='stage-protected'),source==='both'||source===origin);
});
test('guard attachment does not alter current ranks, statuses or base abilities',()=>{
 const m=move('stat_protect_down'),b=board([m]),f=active(b);f.stages.phy_atk=-3;attach(f,'burn');const baseBefore=snap(f.base);cast(b,m);assert.equal(f.stages.phy_atk,-3);assert.equal(f.statuses.length,1);assert.equal(snap(f.base),baseBefore);
});
for(const [guard,request,after]of [['stat_protect_down',2,0],['stat_protect_down',-2,2],['stat_protect_up',2,-2],['stat_protect_up',-2,0]])test('inversion precedes '+guard+' direction check, delta='+request,()=>{
 const b=board([strike]),f=active(b);attachTrait(f,'stat_stage_change_invert');ward(f,guard);const events=[];const preview=go.previewStageChange(f,'phy_atk',request,{source:f});assert.equal(preview.stage,after);go.changeStage(f,'phy_atk',request,{source:f,side:'player',events});assert.equal(f.stages.phy_atk,after);assert.equal(events.filter(e=>e.phase==='before-stage-change').length,1);
});
test('guard blocks stage-changing passives without recursive activation',()=>{
 const hit={...strike,cost:0},b=board([hit]);attachTrait(active(b),'on_use_element_stat_stage','none_pa');ward(active(b),'stat_protect_up');const out=cast(b,hit);assert.equal(active(b).stages.phy_atk,0);assert.equal(out.events.filter(e=>e.type==='stage-protected').length,1);
});
test('existing debuff immunity is still enemy-only while a temporary ward can protect own changes',()=>{
 const b=board([strike]),f=active(b);attachTrait(f,'debuff_immunity');ward(f,'stat_protect_down',1,{change_source:'self'});assert.ok(go.previewStageChange(f,'phy_atk',-1,{source:f}).protection);assert.ok(go.previewStageChange(f,'phy_atk',-1,{source:active(b,'enemy')}).blocked);
});
for(const id of ['clear_buff','clear_debuff','clear_stat_stages','stat_stage_invert'])test('direct '+id+' bypasses all stage protection',()=>{
 const m=move(id,'enemy'),b=board([m]),f=active(b,'enemy');f.stages.phy_atk=3;f.stages.phy_def=-2;ward(f,'stat_protect_all');cast(b,m);assert.equal(f.stages.phy_atk,id==='stat_stage_invert'?-3:id==='clear_debuff'?3:0);assert.equal(f.stages.phy_def,id==='stat_stage_invert'?2:id==='clear_buff'?-2:0);assert.equal(f.timedEffects.size,1);
});
test('three turns include application turn, then expire exactly once; existing poison is not cured',()=>{
 const m=move('status_prevent_all'),b=board([m]),f=active(b);attach(f,'poison');cast(b,m);assert.equal(go.protectionEffects(f,b.turn).length,1);round(b);assert.equal(go.protectionEffects(f,b.turn).length,1);const out=round(b);assert.equal(f.timedEffects.size,0);assert.equal(out.events.filter(e=>e.type==='effect-expired'&&e.name===effects.get('status_prevent_all').name).length,1);assert.equal(f.statuses.length,1);
});
test('same ID refreshes to CSV duration without stacking; different wards coexist',()=>{
 const m=move('stat_protect_all'),b=board([m]),f=active(b);cast(b,m);round(b);cast(b,m);assert.equal(f.timedEffects.size,1);assert.equal([...f.timedEffects.values()][0].expires-b.turn,2);ward(f,'status_prevent_all',b.turn);assert.equal(f.timedEffects.size,2);
});
for(const id of ['stat_protect_down','status_prevent_all'])test('switch clears '+id+' without transfer or changing base data',()=>{
 const m=move(id),b=board([m]),old=active(b);cast(b,m);assert.equal(old.timedEffects.size,1);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(old.timedEffects.size,0);assert.equal(active(b).timedEffects.size,0);
});
test('power relay does not transfer any prevention or stage protection',()=>{
 const relay=[...skills.values()].find(m=>go.moveEffects(m).some(slot=>go.battleEffectKind(defenses.get(slot.id))==='relay'));const b=board([relay]),old=active(b);old.energy=7;ward(old,'stat_protect_all');ward(old,'status_prevent_all');cast(b,relay);assert.equal(b.active.player,1);assert.equal(old.timedEffects.size,0);assert.equal(active(b).timedEffects.size,0);
});
test('guaranteed same-skill ward then negative rank is blocked in preview and actual slots',()=>{
 const m=move('stat_protect_down','self',{effect2:'bf_pa_down2',effect_target2:'self',effect_chance2:100}),b=board([m]);const before=snap(b),p=go.previewDamage(b,'player',m);assert.equal(p.actorAfter.stages.phy_atk,0);assert.equal(snap(b),before);cast(b,m);assert.equal(active(b).stages.phy_atk,0);
});
test('guaranteed same-skill prevention then burn leaves statuses unchanged in preview and actual',()=>{
 const m=move('status_prevent_all','self',{effect2:'burn',effect_target2:'self',effect_chance2:100}),b=board([m]);const before=snap(b),p=go.previewDamage(b,'player',m);assert.equal(p.actorAfter.statuses.length,0);assert.equal(snap(b),before);cast(b,m);assert.equal(active(b).statuses.length,0);
});
test('AI and preview queries use existing protection with no mutation/RNG consumption',()=>{
 const m=ranked('bf_pa_down1','phy_atk',-1,'enemy'),b=board([m]);ward(active(b,'enemy'),'stat_protect_down');let calls=0;b.random=()=>{calls++;return .99};const before=snap(b),p=go.previewDamage(b,'player',m),scores=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));assert.equal(p.targetAfter.stages.phy_atk,0);assert.ok(scores.every(c=>Number.isFinite(c.score)));assert.equal(snap(b),before);assert.equal(calls,0);cast(b,m);assert.equal(active(b,'enemy').stages.phy_atk,p.targetAfter.stages.phy_atk);
});
test('AI scores do not reward rank changes or status infliction that existing wards prevent',()=>{
 for(const [id,guard]of [['bf_pa_down2','stat_protect_down'],['burn','status_prevent_burn']]){const m=move(id,'enemy'),b=board([m]);const score=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId===m.skill_id).score;const without=score();ward(active(b,'enemy'),guard);assert.ok(score()<without,id);}
});
for(const [id,patch]of [['status_prevent_all',{target_stat:'missing_status'}],['status_prevent_all',{turn:0}],['status_prevent_all',{turn:1.5}],['status_prevent_all',{damage_value:1}],['stat_protect_all',{target_stat:'hp'}],['stat_protect_all',{damage_value:2}],['stat_protect_all',{change_source:'ally'}],['stat_protect_all',{start_delay:1}]])test('invalid ward configuration is rejected '+JSON.stringify(patch),()=>{
 const m=move(id),b=board([m]),d=addEffect(b,id,patch);assert.ok(protections.issues(d,[...b.effects.values()]).length);assert.ok(go.moveAvailability(m,b).issues.length);
});


test('prevention avoids on-status-applied passives; stage guard separately blocks their deltas',()=>{
 const m=move('burn','enemy');for(const guard of ['status_prevent_all','stat_protect_up']){const b=board([m]),f=active(b,'enemy');const p=gp.normalize({passive_id:'fixture_status_stage',name:'fixture',passive_type1:'on_status_stat_stage',target_id1:'pa',value1:'2',condition1:'all'},elements,statusIds,types);assert.equal(p.status,'implemented');f.passive=p;f.passiveEffects=p.effects;ward(f,guard);const out=cast(b,m);assert.equal(f.stages.phy_atk,0);assert.equal(f.statuses.length,guard==='status_prevent_all'?0:1);assert.equal(out.events.some(e=>e.type==='stage-protected'),guard==='stat_protect_up');}
});
for(const turns of [1,2,4])test('CSV duration='+turns+' controls exact expiration including application turn',()=>{
 const m=move('stat_protect_all'),b=board([m]),f=active(b);addEffect(b,'stat_protect_all',{turn:turns});let expired=cast(b,m).events.filter(e=>e.type==='effect-expired').length;
 for(let n=1;n<turns;n++){assert.equal(f.timedEffects.size,1);expired+=round(b).events.filter(e=>e.type==='effect-expired').length;}assert.equal(f.timedEffects.size,0);assert.equal(expired,1);assert.equal(go.previewStageChange(f,'phy_atk',1,{source:f}).applied,1);
});
test('blank source defaults to both and zero deltas do not generate protection events',()=>{
 const b=board([strike]),f=active(b);ward(f,'stat_protect_all',1,{change_source:''});for(const source of [f,active(b,'enemy')])assert.equal(go.previewStageChange(f,'phy_atk',1,{source}).applied,0);const events=[];go.changeStage(f,'phy_atk',0,{source:f,side:'player',events});assert.equal(events.length,0);
});
test('protection effects are not cleared by field removal or the first-A status cure',()=>{
 const m=move('status_cure_all'),b=board([m]),f=active(b);ward(f,'status_prevent_all');ward(f,'stat_protect_all');go.clearFields(b,'player');cast(b,m);assert.equal(f.timedEffects.size,2);
});


test('server turn frames, pause/restore and opponent display expose wards/remaining turns without private data',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),{onlineInspectMarkup}=await import('../online-battle-markup.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds();const session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:78123,captureFrames:true}),battle=session.battle;
 const m=move('status_prevent_all','self',{skill_id:'fixture_net_protection',priority:9,effect2:'stat_protect_down',effect_target2:'self',effect_chance2:100,effect3:'stat_protect_up',effect_target3:'enemy',effect_chance3:100}),down=move('bf_pa_down2','enemy',{skill_id:'fixture_down'}),burn=move('burn','enemy',{skill_id:'fixture_burn'});
 battle.skills=new Map(battle.skills);for(const skill of [m,down,burn])battle.skills.set(skill.skill_id,skill);
 for(const side of ['player','enemy']){const f=battle.teams[side][battle.active[side]];f.base={...f.base,skillIds:[m.skill_id,down.skill_id,burn.skill_id,'skill_000'],energy_charge:0,regen_value:0};f.passive=null;f.passiveEffects=[];f.statuses=[];f.stages={phy_atk:0,phy_def:0,sp_atk:0,sp_def:0,speed:0};f.energy=7;}
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_net_guard',(side,packet)=>packets.push({side,packet}));const command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:battle.turn,...extra});const ack=()=>{command('player','battle_ack');command('enemy','battle_ack')};ack();command('player','action',{action:use(m.skill_id)});command('enemy','action',{action:use(down.skill_id)});
 const user=battle.teams.player[battle.active.player];assert.equal(user.stages.phy_atk,0);assert.equal(user.timedEffects.size,2);assert.equal(flow.phase,'playback');flow.setPaused(true);
 for(const side of ['player','enemy']){const restored=flow.restore(side);assert.equal(restored.paused,true);assert.equal(restored.ackRequired,true);assert.deepEqual(restored.state,adapter.initialView(session,side));assert.ok(restored.state.self.protections.length);assert.ok(restored.state.opponent.protections.length);assert.ok(restored.state.self.protections.every(p=>p.turns===2));for(const field of ['hp','maxHp','energy','stats','skillIds','seed'])assert.equal(Object.hasOwn(restored.state.opponent,field),false,field);const html=onlineInspectMarkup(restored.state.opponent,false,'無');assert.match(html,/防止/);assert.match(html,/2ターン/);assert.ok(!html.includes('data-own-value'));}
 flow.setPaused(false);ack();command('player','action',{action:use('skill_000')});command('enemy','action',{action:use(burn.skill_id)});assert.equal(user.statuses.length,0);assert.equal(user.timedEffects.size,2);assert.ok(packets.some(p=>p.packet.events?.some(e=>e.type==='status-prevented')));assert.ok(packets.some(p=>p.packet.events?.some(e=>e.type==='stage-protected')));ack();command('player','action',{action:use('skill_000')});command('enemy','action',{action:use('skill_000')});assert.equal(user.timedEffects.size,0);assert.deepEqual(flow.restore('enemy').state.opponent.protections,[]);
});
test('AI projects new same-move guard before evaluating later rank changes',()=>{
 const m=move('stat_protect_down','self',{effect2:'bf_pa_down2',effect_target2:'self',effect_chance2:100}),b=board([m]);const original=go.previewStageChange,seen=[];go.previewStageChange=(...args)=>{const out=original(...args);seen.push(out);return out};try{ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));}finally{go.previewStageChange=original;}assert.ok(seen.some(p=>p.requestedDelta===-2&&p.applied===0&&p.protection));
});
test('ward chance zero and hostile status-move immunity preserve the existing additional-effect gates',()=>{
 for(const kind of ['chance','hostile']){const m=move('stat_protect_all','enemy',{effect_chance1:kind==='chance'?0:100}),b=board([m]);if(kind==='hostile')attachTrait(active(b,'enemy'),'hostile_status_move_immunity','none');cast(b,m);assert.equal(active(b,'enemy').timedEffects.size,0);}
});
test('new protection labels and timed expiry are handled by offline logs',()=>{
 const m=move('stat_protect_all'),b=board([m]);const out=cast(b,m),event=out.events.find(e=>e.type==='protection-applied');assert.match(get('describeGeneOrderEvent')(event),/3ターン/);const f=active(b),events=[];go.changeStage(f,'phy_atk',1,{source:f,side:'player',events});assert.match(get('describeGeneOrderEvent')(events[0]),/防いだ/);
});
