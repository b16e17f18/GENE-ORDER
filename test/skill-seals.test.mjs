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

const seals=get('geneOrderSkillSeals'),gp=get('geneOrderPassives');
const sealIds=['physical','special','status','attack'].map(c=>'skill_category_seal_'+c).concat('skill_repeat_seal','skill_seal');
const attack={...strike,cost:1},special={...attack,skill_id:'special',attack_type:'special'},support={...attack,skill_id:'support',category:'status',power:0,effect1:'bf_pa_up1',effect_target1:'self',effect_chance1:100};
const cast=(b,p=use('attack'),e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
function board(moves=[attack,special,support],extra={}){const b=make({moves,player:[base({hp:5000,skillIds:moves.map(m=>m.skill_id)})],enemy:[base({hp:5000,speed:10,skillIds:moves.map(m=>m.skill_id)})],...extra});for(const side of ['player','enemy'])active(b,side).energy=5;return b;}
function put(b,id,side='player',patch={}){const f=active(b,side),d={...b.effects.get(id),...patch},p=go.previewSkillSeal(f,d,b.turn);if(p)f.timedEffects=p.fighter.timedEffects;return p;}
const giveSeal=(id,target='enemy',patch={})=>({...statusMove(id),skill_id:'give',priority:5,effect_target1:target,...patch});
const snapshot=b=>JSON.stringify(b,(_,x)=>Object.prototype.toString.call(x)==='[object Map]'?[...x]:Object.prototype.toString.call(x)==='[object Set]'?[...x]:x);

test('six unassigned generic definitions keep the existing 17-column effect schema',()=>{
 assert.equal(read('data/effect.csv').split(/\r?\n/)[0].split(',').length,17);
 for(const id of sealIds){const d=effects.get(id);assert.ok(seals.spec(d));assert.deepEqual([...seals.issues(d)],[]);assert.equal(d.turn,3);for(const m of skills.values())assert.ok(!go.moveEffects(m).some(s=>s.table==='effects'&&s.id===id));}
});
for(const category of ['physical','special','status','attack'])for(const move of [attack,special,support])test(category+' seal checks '+move.skill_id+' by category rather than damage references',()=>{
 const b=board(),f=active(b);put(b,'skill_category_seal_'+category);const blocked=category==='attack'?move.category==='attack':category==='status'?move.category==='status':move.category==='attack'&&move.attack_type===category;
 assert.equal(!!go.checkAction(b,'player',use(move.skill_id)),blocked);assert.equal(go.legalActions(b,'player').some(a=>a.moveId===move.skill_id),!blocked);assert.equal(go.checkAction(b,'player',use('skill_000')),'');assert.equal(f.energy,5);
});
for(const source of ['self','enemy'])test('effect application supports '+source+' and shares preview with live timed state',()=>{
 const m=giveSeal('skill_category_seal_physical',source),b=board([attack,m]),recipient=active(b,source==='self'?'player':'enemy'),before=snapshot(b),preview=go.previewDamage(b,'player',m);assert.equal(snapshot(b),before);assert.ok((source==='self'?preview.actorAfter:preview.targetAfter).timedEffects.has('skill_category_seal_physical'));const out=cast(b,use('give'));assert.ok(out.events.some(e=>e.type==='skill-seal-applied'));assert.ok(recipient.timedEffects.has('skill_category_seal_physical'));
});
test('restriction imposed by the earlier actor cancels the queued move before EN payment and breaks only the chain',()=>{
 const m=giveSeal('skill_category_seal_physical'),b=board([attack,m]);cast(b);const f=active(b);f.energy=5;const before=f.hp;assert.equal(go.checkAction(b,'player',use('attack')),'');const out=cast(b,use('attack'),use('give'));assert.ok(out.events.some(e=>e.type==='skill-sealed'&&e.side==='player'));assert.equal(f.energy,5);assert.equal(f.hp,before);assert.equal(f.moveExecutionHistory.consecutive,0);assert.equal(f.lastExecutedSkillId,'attack');
});
test('repeat seal follows the last executed skill, alternate moves unlock the previous skill, dodge breaks the chain',()=>{
 const b=board();cast(b);put(b,'skill_repeat_seal', 'player',{turn:10});assert.match(go.checkAction(b,'player',use('attack')),/連続/);assert.equal(go.checkAction(b,'player',use('special')),'');cast(b,use('special'));assert.equal(go.checkAction(b,'player',use('attack')),'');assert.ok(go.checkAction(b,'player',use('special')));cast(b,use('skill_000'));assert.equal(go.checkAction(b,'player',use('special')),'');assert.equal(active(b).lastExecutedSkillId,'special');
});
test('fixed seal fails without execution history and captures its target only when applied or reapplied',()=>{
 const b=board();assert.equal(put(b,'skill_seal'),null);cast(b);put(b,'skill_seal','player',{turn:10});const f=active(b);assert.equal(f.timedEffects.get('skill_seal').sealedSkillId,'attack');cast(b,use('special'));assert.ok(go.checkAction(b,'player',use('attack')));assert.equal(go.checkAction(b,'player',use('special')),'');const refreshed=put(b,'skill_seal','player',{turn:10});assert.ok(refreshed.replaced);assert.equal(f.timedEffects.size,1);assert.equal(f.timedEffects.get('skill_seal').sealedSkillId,'special');assert.equal(go.checkAction(b,'player',use('attack')),'');
});
test('fixed-seal effect without history logs failure without leaving timed state',()=>{
 const m=giveSeal('skill_seal'),b=board([m]);const out=cast(b,use('give'));assert.ok(out.events.some(e=>e.type==='skill-seal-failed'));assert.equal(active(b,'enemy').timedEffects.size,0);
});
for(const interruption of ['dodge','sleep','energy'])test('last executed normal move survives '+interruption+' while consecutive-use history resets',()=>{
 const b=board(),f=active(b);cast(b);if(interruption==='dodge')cast(b,use('skill_000'));if(interruption==='sleep'){attach(f,'sleep',3);cast(b);f.statuses=[];}if(interruption==='energy'){const m=giveSeal('en_down2'),c=board([attack,m]);cast(c);const actor=active(c);actor.energy=1;cast(c,use('attack'),use('give'));assert.equal(actor.energy,0);assert.equal(actor.lastExecutedSkillId,'attack');assert.equal(actor.moveExecutionHistory.consecutive,0);assert.ok(put(c,'skill_seal'));return;}assert.equal(f.moveExecutionHistory.consecutive,0);assert.equal(f.lastExecutedSkillId,'attack');assert.ok(put(b,'skill_seal'));
});
for(const outcome of ['evade','immune','decoy'])test('executed '+outcome+' still records repeat/fixed targets',()=>{
 const m={...attack,element:outcome==='immune'?'earth':'none'},b=board([m]),f=active(b),target=active(b,'enemy');if(outcome==='immune')target.base={...target.base,element_1:'wind'};if(outcome==='evade')target.dodgeActive=true;if(outcome==='decoy')target.decoy={hp:1000,maxHp:1000};cast(b);assert.equal(f.lastExecutedSkillId,'attack');assert.equal(f.moveExecutionHistory.consecutive,1);put(b,'skill_repeat_seal');assert.ok(go.checkAction(b,'player',use('attack')));assert.ok(put(b,'skill_seal'));
});
for(const duration of [1,2,4])test('duration '+duration+' includes application turn and expires exactly once',()=>{
 const m=giveSeal('skill_category_seal_physical'),b=board([m,attack]);b.effects=new Map(b.effects);b.effects.set('skill_category_seal_physical',{...b.effects.get('skill_category_seal_physical'),turn:duration});let expired=cast(b,use('give')).events.filter(e=>e.type==='effect-expired').length;
 for(let i=1;i<duration;i++){assert.ok(go.checkAction(b,'enemy',use('attack')));expired+=round(b).events.filter(e=>e.type==='effect-expired').length;}assert.equal(go.checkAction(b,'enemy',use('attack')),'');assert.equal(expired,1);
});
test('refresh does not stack; different restrictions coexist and passive healing seal keeps existing behavior',()=>{
 const b=board();cast(b);for(const id of sealIds)put(b,id);assert.equal(active(b).timedEffects.size,6);round(b);put(b,'skill_category_seal_physical');assert.equal(active(b).timedEffects.size,6);assert.equal(active(b).timedEffects.get('skill_category_seal_physical').expires,b.turn+3);assert.ok(go.checkAction(b,'player',use('attack')));assert.ok(go.checkAction(b,'player',use('support')));assert.equal(go.checkAction(b,'player',use('skill_000')),'');
});
test('normal switching and KO remove restrictions and the fixed-seal history',()=>{
 const m=giveSeal('skill_category_seal_physical'),b=board([attack,m],{player:[base({hp:5000,skillIds:['attack','give']}),base({character_id:'bench',skillIds:['attack']})]});cast(b);put(b,'skill_category_seal_physical');const f=active(b);assert.equal(go.checkAction(b,'player',{type:'switch',index:1}),'');cast(b,{type:'switch',index:1});assert.equal(f.lastExecutedSkillId,null);assert.equal(f.timedEffects.size,0);
 const lethal={...attack,skill_id:'lethal',power:99999,priority:9},c=board([attack,lethal]);cast(c);put(c,'skill_category_seal_status');const own=active(c);cast(c,use('attack'),use('lethal'));assert.ok(own.fainted);assert.equal(own.lastExecutedSkillId,null);assert.equal(go.skillSeals(own,c.turn).length,0);
});
test('transformation retains fixed ID and restrictions without copying the targets execution history',()=>{
 const b=board();cast(b);put(b,'skill_seal');const f=active(b),target=active(b,'enemy');target.base={...target.base,skillIds:['special']};target.lastExecutedSkillId='support';Object.assign(f,go.transformedFighter(f,target));assert.deepEqual([...go.battleSkills(f)],['special']);assert.equal(f.lastExecutedSkillId,'attack');assert.equal(f.timedEffects.get('skill_seal').sealedSkillId,'attack');assert.equal(go.checkAction(b,'player',use('special')),'');go.clearTransform(f,[],'player');assert.ok(go.checkAction(b,'player',use('attack')));
});
for(const id of ['skill_category_seal_physical','skill_seal','skill_repeat_seal'])test('charge release under '+id+' follows reservation rules without duplicate EN payment',()=>{
 const charge={...skills.get('skill_054'),skill_id:'charge',power_rule:'',cost:2,effect1:'none',effect2:'none',effect3:'none',attack_type:'physical'},b=board([charge]),f=active(b);cast(b,use('charge'));assert.ok(f.pending);assert.equal(f.energy,3);assert.equal(f.moveExecutionHistory.consecutive,1);put(b,id,'player',{turn:2});
 if(id!=='skill_repeat_seal'){assert.ok(go.checkAction(b,'player',use('charge')));assert.deepEqual([...go.legalActions(b,'player')],[]);assert.deepEqual({...ai.choose(ai.observe(b,'player')).action},{type:'skip'});for(let i=0;i<2;i++){cast(b,{type:'skip'});assert.ok(f.pending);assert.equal(f.energy,3);}assert.equal(go.checkAction(b,'player',use('charge')),'');}
 else assert.equal(go.checkAction(b,'player',use('charge')),'');cast(b,use('charge'));assert.equal(f.pending,null);assert.equal(f.energy,3);assert.equal(f.moveExecutionHistory.consecutive,1);
});
test('AI filters sealed moves in every tendency and predictions never mutate state or consume RNG',()=>{
 for(const type of Object.keys(get('ENEMY_AI_TYPE_CONFIGS'))){let rolls=0;const b=board(undefined,{random:()=>{rolls++;return .99;}});active(b).base={...active(b).base,ai_type:type};put(b,'skill_category_seal_attack');const before=snapshot(b),chosen=ai.choose(ai.observe(b,'player'));assert.ok(chosen.action);assert.equal(go.checkAction(b,'player',chosen.action),'');assert.ok(chosen.candidates.every(c=>!['attack','special'].includes(c.action.moveId)));assert.equal(snapshot(b),before);assert.equal(rolls,0);}
});
test('AI values legal enemy attack suppression and preview captures effect state without modifying real history',()=>{
 const m=giveSeal('skill_category_seal_attack'),b=board([attack,m]),before=snapshot(b),candidates=ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true}));assert.ok(Number.isFinite(candidates.find(c=>c.action.moveId==='give').score));assert.equal(snapshot(b),before);const p=go.previewDamage(b,'player',m);assert.ok(p.targetAfter.timedEffects.has('skill_category_seal_attack'));
});
for(const patch of [{target_stat:'magic'},{turn:0},{turn:1.5},{damage_value:1},{damage_value:''},{damage_type:'fixed_hp'},{start_delay:1}])test('invalid category restriction is diagnosed '+JSON.stringify(patch),()=>{
 const d={...effects.get('skill_category_seal_attack'),...patch};assert.ok(seals.issues(d).length);assert.equal(go.effectKind(d),null);const b=board([giveSeal(d.effect_id)]);b.effects=new Map(b.effects);b.effects.set(d.effect_id,d);assert.ok(go.moveAvailability(b.skills.get('give'),b).issues.length);
});
for(const id of ['skill_repeat_seal','skill_seal'])test(id+' rejects category targets rather than last_used',()=>assert.ok(seals.issues({...effects.get(id),target_stat:'physical'}).length));

test('self fixed seal captures the just-executed technique, while a failed application uses no target RNG',()=>{
 const m=giveSeal('skill_seal','self'),b=board([attack,m]),preview=go.previewDamage(b,'player',m);assert.equal(preview.actorAfter.timedEffects.get('skill_seal').sealedSkillId,'give');cast(b,use('give'));assert.equal(active(b).timedEffects.get('skill_seal').sealedSkillId,'give');assert.ok(go.checkAction(b,'player',use('give')));assert.equal(go.checkAction(b,'player',use('attack')),'');
});
test('heal_block and timed restrictions share their gate and preserve existing direct-heal classification',()=>{
 const heal={...support,skill_id:'healing',effect1:'bf_heal_half'},m=giveSeal('skill_category_seal_status'),b=board([heal,m]);const p=gp.normalize({passive_id:'fixture_heal_block',name:'回復封印',passive_type1:'heal_block',target_id1:'hp',value1:'0'},elements,statusIds,types);assert.equal(p.status,'implemented');const target=active(b,'enemy');target.passive=p;target.passiveEffects=p.effects;assert.match(go.checkAction(b,'player',use('healing')),/回復/);assert.equal(go.moveRestriction(b,'player',heal).passive,p.effects[0]);put(b,'skill_category_seal_status');assert.ok(go.moveRestriction(b,'player',heal).effect);
});
test('form skill overrides retain timed seals and the independent last-execution history',()=>{
 const b=board(),f=active(b);cast(b);put(b,'skill_seal');f.form={form_id:'fixture_form',definition:{skill1:'special'}};assert.equal(f.lastExecutedSkillId,'attack');assert.ok(f.timedEffects.has('skill_seal'));assert.ok(go.battleSkills(f).includes('special'));assert.equal(go.checkAction(b,'player',use('special')),'');go.clearForm(f,'player',[]);assert.ok(go.checkAction(b,'player',use('attack')));
});

test('server rejects sealed inputs, restores timed states and projects no hidden moves or seal target IDs',async()=>{
 const {loadBattleAdapter}=await import('../server/battle-adapter.mjs'),{BattleFlow}=await import('../server/battle-flow.mjs'),{onlineInspectMarkup}=await import('../online-battle-markup.mjs');const adapter=loadBattleAdapter(),ids=adapter.eligibleCharacterIds(),session=adapter.createBattle({player:ids.slice(0,3),enemy:ids.slice(3,6),seed:47601,captureFrames:true}),b=session.battle;
 const m=giveSeal('skill_seal','enemy',{skill_id:'net_seal'}),hit={...attack,skill_id:'net_private_attack'},alt={...special,skill_id:'net_private_alternative'};b.skills=new Map(b.skills);for(const move of [m,hit,alt])b.skills.set(move.skill_id,move);
 for(const side of ['player','enemy']){const f=b.teams[side][b.active[side]];f.base={...f.base,skillIds:side==='player'?[m.skill_id]:[hit.skill_id,alt.skill_id],energy_charge:0,regen_value:0,evasion_percent:0};f.form=null;f.formDefs=[];f.passive=null;f.passiveEffects=[];f.statuses=[];f.energy=7;f.hp=f.maxHp=5000;f.lastExecutedSkillId=side==='enemy'?hit.skill_id:null;}
 const packets=[],flow=new BattleFlow(adapter,session,'fixture_seals',(side,packet)=>packets.push({side,packet})),command=(side,type,extra={})=>flow.command(side,{type,battle_id:flow.id,revision:flow.revision,turn:b.turn,...extra}),ack=()=>{command('player','battle_ack');command('enemy','battle_ack');};ack();command('player','action',{action:use(m.skill_id)});command('enemy','action',{action:use(hit.skill_id)});assert.equal(flow.phase,'playback');const f=b.teams.enemy[0];assert.equal(f.energy,7);assert.equal(f.timedEffects.get('skill_seal').sealedSkillId,hit.skill_id);
 assert.ok(packets.some(p=>p.packet.events?.some(e=>e.type==='skill-sealed')));flow.setPaused(true);for(const side of ['player','enemy']){const r=flow.restore(side);assert.deepEqual(r.state,adapter.initialView(session,side));const subject=side==='enemy'?r.state.self:r.state.opponent;assert.equal(subject.skillSeals[0].turns,2);assert.match(onlineInspectMarkup(subject,side==='enemy','無'),/特定技封印/);assert.equal(JSON.stringify(r).includes('sealedSkillId'),false);assert.equal(JSON.stringify(r).includes('lastExecutedSkillId'),false);for(const field of ['hp','maxHp','energy','stats','skillIds','seed'])assert.equal(Object.hasOwn(r.state.opponent,field),false,field);if(side==='player'){assert.equal(JSON.stringify(r).includes(alt.skill_id),false);assert.equal(JSON.stringify(r).includes(hit.skill_id),false);}}
 flow.setPaused(false);ack();const before=snapshot(b);assert.throws(()=>command('enemy','action',{action:use(hit.skill_id)}),/ILLEGAL_ACTION/);assert.equal(snapshot(b),before);assert.equal(session.history.length,1);const controls=adapter.controls(session,'enemy');assert.equal(controls.moves.find(m=>m.id===hit.skill_id).available,false);assert.match(controls.moves.find(m=>m.id===hit.skill_id).reason,/封印/);assert.equal(controls.moves.find(m=>m.id===alt.skill_id).available,true);
 command('enemy','action',{action:use(alt.skill_id)});command('player','action',{action:use('skill_000')});assert.equal(session.history.length,2);assert.equal(f.timedEffects.get('skill_seal').sealedSkillId,hit.skill_id);
});


