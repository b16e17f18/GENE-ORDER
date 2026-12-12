import { battleSkillCatalog } from '../test-support/skill-catalog.mjs';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
  return go.createBattle({effects,battleEffects:defenses,passives,powerRules,skills:battleSkillCatalog(skills,moves),effectiveness:chart,
    player:player??[base({skillIds:moves.map(m=>m.skill_id)})],enemy:enemy??[base({character_id:'target',name:'Target',hp:2000})],random,...other});
}
const active = (b,s='player') => go.activeFighter(b,s);
const attach = (fighter,id,turns=effects.get(id).turn,patch={}) => fighter.statuses.push({definition:{...effects.get(id),...patch},turns});
const round = b => go.resolveTurn(b,{player:wait,enemy:wait});
const statusMove = id => ({ ...strike,skill_id:'give-'+id,name:id,category:'status',power:0,cost:0,effect1:id,effect_target1:'enemy',effect_chance1:100 });






const gp=get('geneOrderPassives'), fd=get('geneOrderFormData');
const forms=new Map(rows('form').map(fd.normalize).map(r=>[r.form_id,r]));
const species=get('masterIdLookup')(rows('species'),'species_id');
const characters=new Map(rows('character').filter(r=>r.name).map(r=>[r.character_id,get('normalizeCharacter')(r,elements,species)]));
const copen=()=>({...characters.get('character_040'),skillIds:['attack']}), quantum=()=>({...characters.get('character_043'),skillIds:['attack']});
const snap=v=>JSON.stringify(v,(_,x)=>x instanceof Map?[...x]:x instanceof Set?[...x]:x);
// Mechanics tests deliberately keep their controlled moves; loadout overrides are
// checked separately below and in form-skills.test.mjs against the untouched CSV.
const mechanicsForms=new Map([...forms].map(([id,f])=>[id,{...f,...Object.fromEntries(fd.skillColumns.map(k=>[k,'']))}]));
const originalCopen=characters.get('character_040'),formRow=rows('form').find(r=>r.form_id==='copen_true');
const expectedForm=Object.fromEntries(Object.entries({hp:'hp',phy_atk:'pa',phy_def:'pd',sp_atk:'sa',sp_def:'sd',speed:'sp',regen_value:'regen_value',evasion_percent:'evasion_percent',energy_charge:'cost_charge'}).map(([stat,col])=>[stat,Number(formRow[col])]));
const halfHp=Math.floor(originalCopen.hp/2),triggerLoss=originalCopen.hp-halfHp;
const setup=(who=copen(),options={})=>make({forms:mechanicsForms,player:[who,base({character_id:'reserve'})],enemy:[base({character_id:'enemy',hp:2000})],...options});
const damage=(b,n)=>{const events=[];go.applyHPDamage(active(b),n,{side:'player',events});return events;};
for(const hp of [halfHp+1,halfHp,Math.floor(halfHp/2),1,0])test('Copen exact HP threshold and max-HP difference: '+hp,()=>{const b=setup(),a=active(b),master=snap(a.base),en=a.energy;const ev=damage(b,originalCopen.hp-hp);if(hp>0&&hp<=halfHp){assert.equal(a.form.form_id,'copen_true');assert.equal(a.maxHp,expectedForm.hp);assert.equal(a.hp,hp+expectedForm.hp-originalCopen.hp);assert.equal(ev.filter(e=>e.type==='form-changed').length,1);assert.ok(ev.some(e=>e.type==='passive'&&e.text.includes('真の姿を現した')));}else{assert.equal(a.form,undefined);assert.equal(a.maxHp,originalCopen.hp);assert.equal(a.hp,hp);assert.equal(ev.some(e=>e.type==='form-changed'),false);}assert.equal(a.energy,en);assert.equal(snap(a.base),master);});
test('Copen true base stats, evasion and EN charge match the formal CSV',()=>{const b=setup(),a=active(b);damage(b,triggerLoss);const p=go.battleBase(a);for(const [k,n]of Object.entries(expectedForm))assert.equal(p[k],n,k);assert.equal(go.evasionRate(a,b.turn),expectedForm.evasion_percent);assert.equal(go.effectiveEnergyCharge(a,b.turn),expectedForm.energy_charge);assert.equal(go.battleAppearance(a).imageSrc,'./asset/character/'+formRow.image_id);});
test('HP restoration never reverts form and repeated low HP cannot reactivate',()=>{const b=setup(),a=active(b);damage(b,triggerLoss);a.hp=a.maxHp;damage(b,150);assert.equal(a.maxHp,expectedForm.hp);assert.equal(a.hp,79);assert.equal(a.formUses.get('copen_true'),1);});
test('stages, statuses, EN, elements, skills, passive and field state survive change with blank form elements',()=>{const inherited={...mechanicsForms.get('copen_true'),element_1:'',element_2:'',elementOverrides:{}},b=setup(copen(),{forms:new Map([...mechanicsForms,['copen_true',inherited]])}),a=active(b);a.stages.phy_atk=2;a.stages.sp_def=-1;attach(a,'burn');a.energy=6;a.currentElements=['light','wind'];go.installField(b,'player',defenses.get('field_sanctuary'));const fieldsBefore=snap([go.fieldEffectsForSide(b,'player'),go.fieldEffectsForSide(b,'enemy')]);const skillsBefore=snap(go.battleSkills(a)),p=go.battlePassive(a);damage(b,triggerLoss);assert.equal(a.stages.phy_atk,2);assert.equal(a.stages.sp_def,-1);assert.equal(a.statuses[0].definition.effect_id,'burn');assert.equal(a.energy,6);assert.equal(snap(go.currentElements(a)),snap(['light','wind']));assert.equal(snap(go.battleSkills(a)),skillsBefore);assert.equal(snap([go.fieldEffectsForSide(b,'player'),go.fieldEffectsForSide(b,'enemy')]),fieldsBefore);assert.equal(go.battlePassive(a),p);assert.equal(go.statValue(a,'phy_atk'),expectedForm.phy_atk);assert.equal(go.effectivePriority(b,'player',statusMove('heal_half')),1);});
test('normal and special switching preserve a persistent form',()=>{for(const special of [false,true]){const move=skills.get('skill_042'),b=setup(copen(),{moves:[strike,move]}),a=active(b);a.base={...a.base,skillIds:['attack',move.skill_id]};damage(b,triggerLoss);a.energy=7;go.resolveTurn(b,{player:special?{...use(move.skill_id),switchIndex:1}:{type:'switch',index:1},enemy:wait});assert.equal(a.form.form_id,'copen_true');assert.equal(a.maxHp,expectedForm.hp);assert.equal(go.statValue(a,'phy_atk'),expectedForm.phy_atk);}});
test('forms are independent on opposing instances of the same character',()=>{const b=setup(copen(),{enemy:[copen(),base({character_id:'e_reserve'})]});damage(b,triggerLoss);assert.equal(active(b).form.form_id,'copen_true');assert.equal(active(b,'enemy').form,undefined);assert.equal(active(b,'enemy').maxHp,originalCopen.hp);});
test('passive CSV is the only source of the HP condition',()=>{const b=setup(),a=active(b);const row={...rows('passive').find(r=>r.passive_id==='passive_040'),condition2:'self_hp_lte:1/3'};const p=gp.normalize(row,elements,statusIds,types,new Map(forms));a.passive=p;a.passiveEffects=p.effects;damage(b,triggerLoss);assert.equal(a.form,undefined);damage(b,a.hp-Math.floor(originalCopen.hp/3));assert.equal(a.form.form_id,'copen_true');assert.equal(forms.get('copen_true').trigger_value,'');});
for(const element of ['none','fire','water','thunder','ice','wind','earth','light','dark'])test('Quantum visual follows first current element without changing performance: '+element,()=>{const b=setup(quantum()),a=active(b);const before=snap([a.base,a.hp,a.maxHp,a.energy,a.stages,go.battleSkills(a),go.battlePassive(a)]);a.currentElements=[element,'water'];assert.equal(go.currentFormId(a),'quantum_'+element);assert.equal(go.battleAppearance(a).imageSrc,'./asset/character/character_043'+(element==='none'?'':'_'+element)+'.png');assert.equal(snap([a.base,a.hp,a.maxHp,a.energy,a.stages,go.battleSkills(a),go.battlePassive(a)]),before);assert.deepEqual([...go.currentElements(a)],[...new Set([element,'water'])]);});
test('Quantum actual attack adapts and restores image on switching',()=>{const move={...strike,cost:0,element:'ice'},b=setup(quantum(),{moves:[move]}),a=active(b);go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(go.currentFormId(a),'quantum_ice');assert.equal(go.effectivePriority(b,'player',{...move,power:60}),1);go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(go.currentFormId(a),'quantum_none');assert.equal(go.battleAppearance(a).imageSrc,'./asset/character/character_043.png');});
test('blank overrides inherit while configured zeros remain actual zero',()=>{const row={...formRow,hp:'',pa:'',regen_value:'0',evasion_percent:'0',cost_charge:'0'},f=fd.normalize(row),b=setup(copen(),{forms:new Map([[row.form_id,f]])}),a=active(b);damage(b,triggerLoss);assert.equal(a.maxHp,originalCopen.hp);assert.equal(go.battleBase(a).phy_atk,originalCopen.phy_atk);assert.equal(go.naturalRecovery(a),0);assert.equal(go.evasionRate(a),0);assert.equal(go.effectiveEnergyCharge(a),0);});
test('form validation catches missing IDs, duplicate elements, invalid numbers and absent images',()=>{const raw=rows('form'),chars=new Map(rows('character').map(r=>[r.character_id,r]));assert.deepEqual([...fd.issues(raw,chars,elements,()=>true)],[]);for(const patch of [{character_id:'missing'},{form_id:''},{hp:'0'},{evasion_percent:'101'},{hp:'NaN'},{hp_change_mode:'bad'},{trigger_value:'50'}])assert.ok(fd.issues([{...raw[0],...patch}],chars,elements,()=>true).length);assert.ok(fd.issues(raw,chars,elements,()=>false).some(i=>i.field==='image_id'));assert.ok(fd.issues([...raw,raw[1]],chars,elements).length);});
test('missing form reference is diagnosed and passive_037 retains quarter damage values',()=>{const table={...Object.fromEntries(Object.keys(get('GO_DATA_IDS')).map(key=>[key,[]])),characters:rows('character'),passives:rows('passive'),passiveTypes:rows('passive_type'),skills:rows('skill'),effects:rows('effect'),battleEffects:rows('battle_effect'),powerRules:rows('power_rule'),elements:rows('element'),effectiveness:rows('element_effectiveness'),species:rows('species'),animations:rows('animation'),forms:[]};assert.ok(get('validateGeneOrderData')(table,()=>true).some(i=>i.table==='passives'&&i.value==='copen_true'));const p=passives.get('passive_037');assert.deepEqual([...p.effects.map(e=>e.value)],[.25,.25]);});
test('transform suspends native forms and refuses copied foreign form triggers',()=>{const b=setup(copen()),a=active(b),t=active(b,'enemy'),projected=go.transformedFighter(a,t);a.transform=projected.transform;a.stages=projected.stages;a.currentElements=projected.currentElements;damage(b,80);assert.equal(a.form,undefined);assert.equal(go.battleAppearance(a).character_id,'enemy');go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(a.transform,null);assert.equal(a.form,undefined);});
test('existing persistent form returns after transform is removed on switch',()=>{const b=setup(),a=active(b),t=active(b,'enemy');damage(b,triggerLoss);const projected=go.transformedFighter(a,t);a.transform=projected.transform;a.currentElements=projected.currentElements;go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});assert.equal(a.form.form_id,'copen_true');assert.equal(go.battleAppearance(a).imageSrc,'./asset/character/character_040_true.png');});
test('battle end clears true form without reviving defeated fighters; new battle starts normal',()=>{const hit={...strike,cost:0,power:10000},b=setup(copen(),{moves:[hit],enemy:[base({hp:1,character_id:'last'})]}),a=active(b);damage(b,triggerLoss);go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(b.winner,'player');assert.equal(a.form,null);assert.equal(a.maxHp,originalCopen.hp);assert.ok(a.hp<=originalCopen.hp);assert.equal(go.currentFormId(active(setup())),null);});
test('actual hit preview includes HP gain, new abilities and recovery without mutation or RNG draws',()=>{const move={...strike,cost:0,power:40},b=setup(base({skillIds:['attack']}),{moves:[move],enemy:[copen(),base({character_id:'e_reserve'})]}),t=active(b,'enemy');t.hp=halfHp+1;const before=snap(b);const p=go.previewDamage(b,'player',move);assert.ok(p.formEvents.length);assert.equal(snap(b),before);const out=go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.ok(out.events.some(e=>e.type==='form-changed'));assert.equal(go.battleBase(t).phy_atk,expectedForm.phy_atk);assert.equal(t.hp,p.targetHp+go.naturalRecovery(p.targetAfter,p.targetHp));assert.equal(t.maxHp,expectedForm.hp);assert.equal(out.events.find(e=>e.type==='move').actualDamage,p.actualDamage);});
test('residual preview handles max-HP change between sequential status damage and recovery',()=>{const b=setup(),a=active(b);a.hp=80;attach(a,'poison',7,{damage_value:5});attach(a,'burn',5,{damage_value:5});const before=snap(b),preview=go.previewTurnEndRecovery(a);assert.equal(snap(b),before);round(b);assert.equal(a.maxHp,expectedForm.hp);assert.equal(a.hp,preview.hp);});
function costFormBattle(){
 const b=setup(),a=active(b),p=gp.normalize({passive_id:'fixture_cost',name:'Cost form',passive_type1:'form_change',target_id1:'copen_true',value1:'1',condition1:'self_hp_lte:1/2',passive_type2:'priority_move_hp_cost',target_id2:'hp',value2:-.5,condition2:'1'},elements,statusIds,types);
 assert.equal(p.status,'implemented');a.passive=p;a.passiveEffects=p.effects;a.energy=go.MAX_ENERGY;const move={...strike,cost:0,priority:1};b.skills.set('attack',move);return {b,a,move};
}
test('HP costs trigger before attack damage calculation and preserve EN',()=>{
 const {b,a,move}=costFormBattle();
 // Odd max HP rounds the half-HP cost down. Start 1 HP below full so the cost
 // crosses the current CSV's half-HP threshold, rather than changing that rule.
 a.hp=a.maxHp-1;assert.equal(a.form,undefined);const before=snap(b),energy=a.energy;
 const preview=go.previewDamage(b,'player',move);assert.equal(snap(b),before);assert.equal(preview.hpCost,Math.floor(originalCopen.hp/2));
 const out=go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(a.maxHp,expectedForm.hp);assert.equal(a.energy,energy);
 assert.ok(out.events.findIndex(e=>e.type==='form-changed')<out.events.findIndex(e=>e.type==='move'));
 assert.equal(out.events.find(e=>e.type==='move').actualDamage,preview.actualDamage);assert.equal(a.hp,preview.actorHp+go.naturalRecovery(preview.actorAfter,preview.actorHp));
});
test('rounded half-HP cost from full odd HP does not falsely trigger a half-HP form',()=>{
 const {b,a,move}=costFormBattle();assert.equal(a.maxHp%2,1);const preview=go.previewDamage(b,'player',move);
 assert.equal(preview.hpCost,Math.floor(a.maxHp/2));assert.equal(preview.actorHp,Math.ceil(a.maxHp/2));assert.equal(preview.actorAfter.form,undefined);
 const out=go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(a.form,undefined);assert.equal(a.maxHp,originalCopen.hp);assert.equal(out.events.some(e=>e.type==='form-changed'),false);assert.equal(a.hp,preview.actorHp+go.naturalRecovery(preview.actorAfter,preview.actorHp));
});

for(const source of ['recoil','reflection','field','decoy'])test('all HP loss paths activate form immediately: '+source,()=>{let b,a;if(source==='field'){b=setup();a=active(b);a.hp=80;go.installField(b,'enemy',{...defenses.get('field_spreading_fire'),damage_value:5});round(b);}else if(source==='decoy'){const move=skills.get('skill_069')??skills.get('skill_006');const def=[...defenses.values()].find(d=>go.battleEffectKind(d)==='decoy');const move2={...statusMove('heal_en'),effect1:'none',effect_chance1:0,battle_effect1:def.battle_effect_id,battle_effect_chance1:100};b=setup(copen(),{moves:[move2]});a=active(b);a.base={...a.base,skillIds:[move2.skill_id]};a.hp=90;a.energy=7;go.resolveTurn(b,{player:use(move2.skill_id),enemy:wait});}else{const hit={...strike,cost:0,power:40,attack_type:source==='reflection'?'special':'physical',...(source==='recoil'?{effect1:'recoil_25',effect_target1:'self',effect_chance1:100}:{})};b=setup(copen(),{moves:[hit]});a=active(b);a.hp=77;if(source==='reflection'){const d=defenses.get('reflection');active(b,'enemy').defenses.set('reflection',{definition:d,starts:b.turn,expires:b.turn+3});}go.resolveTurn(b,{player:use('attack'),enemy:wait});}assert.equal(a.form?.form_id,'copen_true');assert.equal(a.maxHp,expectedForm.hp);});
test('repeat-count damage is aggregated once before form change, matching existing multihit model',()=>{const hit={...strike,cost:0,power:40,repeat_count:3},b=setup(base(),{moves:[hit],enemy:[copen(),base({character_id:'e_reserve'})]}),target=active(b,'enemy');target.hp=100;const out=go.resolveTurn(b,{player:use('attack'),enemy:wait});assert.equal(out.events.filter(e=>e.type==='move').length,1);assert.equal(out.events.filter(e=>e.type==='form-changed').length,1);});
test('AI observes the active form and predicts the same defense and recovery without using battle RNG',()=>{let rolls=0;const b=setup(copen(),{random:()=>{rolls++;return .8;}}),a=active(b);damage(b,triggerLoss);const before=snap(b),n=rolls,obs=ai.observe(b,'player',{revealFixedMoves:true}),copy=go.activeFighter(obs,'player');assert.equal(go.statValue(copy,'phy_atk'),go.statValue(a,'phy_atk'));assert.equal(go.evasionRate(copy),expectedForm.evasion_percent);assert.equal(go.effectiveEnergyCharge(copy),expectedForm.energy_charge);ai.choose(obs,{random:()=>.8});assert.equal(rolls,n);assert.equal(snap(b),before);});

function simulateForms(games,firstSeed=73000){const started=Date.now();let finished=0,capped=0,activations=0,preFormKo=0,copenWins=0,copenLosses=0,draws=0,turns=0;const observedImages=new Set(),cappedSeeds=[];const images=new Set(['character_040','character_043'].map(id=>characters.get(id).imageSrc).concat([...forms.values()].map(f=>f.imageSrc)));for(const src of images)if(src)assert.ok(existsSync(new URL('../'+src,import.meta.url)),src);const attacks=[...skills.values()].filter(m=>m.category==='attack'&&m.power>0&&m.cost<=3&&!go.moveAvailability(m,{effects,battleEffects:defenses,powerRules}).issues.length);for(let i=0;i<games;i++){let state=firstSeed+i;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296),quantumSkills=Array.from({length:4},(_,n)=>attacks[(i*7+n*13)%attacks.length].skill_id);const c={...characters.get('character_040')},q={...characters.get('character_043'),skillIds:quantumSkills};const copenSide=i%2?'enemy':'player',other=copenSide==='player'?'enemy':'player',teams={[copenSide]:[c],[other]:[q]};if(i%10===0){teams[copenSide].push({...q});teams[other].push({...c});}const b=make({forms,moves:[...skills.values()],player:teams.player,enemy:teams.enemy,random}),tracked=b.teams[copenSide][0];let activated=false;const limit=i%10===0?160:100;for(let turn=0;turn<limit&&!b.winner;turn++){const selected=Object.fromEntries(['player','enemy'].map(side=>{const action=ai.choose(ai.observe(b,side,{revealFixedMoves:true}),{random}).action;assert.equal(go.checkAction(b,side,action),'');return [side,action];}));const out=go.resolveTurn(b,selected);assert.equal(out.pendingSwitch,null);if(out.events.some(e=>e.type==='form-changed'&&e.side===copenSide&&e.actor===tracked.base.name)){assert.equal(activated,false);activated=true;}for(const side of ['player','enemy'])for(const f of b.teams[side]){assert.ok(Number.isFinite(f.hp)&&f.hp>=0&&f.hp<=f.maxHp);assert.ok(Number.isFinite(f.maxHp)&&f.maxHp>0);assert.ok(Number.isInteger(f.energy)&&f.energy>=0&&f.energy<=go.MAX_ENERGY);assert.ok(Object.values(f.stages).every(n=>n>=-6&&n<=6));for(const stat of ['phy_atk','phy_def','sp_atk','sp_def','speed'])assert.ok(Number.isFinite(go.statValue(f,stat,{opponent:go.activeFighter(b,side==='player'?'enemy':'player')})));for(const count of f.formUses.values())assert.ok(count<=1);const image=go.battleAppearance(f).imageSrc;assert.ok(images.has(image),image);if(f.base.character_id==='character_043')observedImages.add(image);}turns++;}if(activated)activations++;if(tracked.fainted&&!activated)preFormKo++;if(b.winner){finished++;if(b.winner==='draw')draws++;else if(b.winner===copenSide)copenWins++;else copenLosses++;}else{capped++;cappedSeeds.push(firstSeed+i);}if((i+1)%250===0){mkdirSync(new URL('../.cache/',import.meta.url),{recursive:true});writeFileSync(new URL('../.cache/forms-simulation-progress.json',import.meta.url),JSON.stringify({games:i+1,finished,capped,activations,elapsedMs:Date.now()-started}));}}return {games,firstSeed,lastSeed:firstSeed+games-1,finished,capped,cappedSeeds,exceptions:0,illegal:0,turns,copenActivations:activations,copenActivationRate:activations/games,copenKoBeforeActivation:preFormKo,copenKoBeforeActivationRate:preFormKo/games,copenWins,copenLosses,draws,copenWinRateAmongCompleted:finished?copenWins/finished:null,quantumImages:observedImages.size,elapsedMs:Date.now()-started};}
test('form AI-vs-AI smoke battles',t=>{const result=simulateForms(8);assert.equal(result.games,8);t.diagnostic(JSON.stringify(result));});
test('2,000 form AI-vs-AI simulations',t=>{const result=simulateForms(2000);assert.equal(result.games,2000);assert.equal(result.finished+result.capped,2000);mkdirSync(new URL('../.cache/',import.meta.url),{recursive:true});writeFileSync(new URL('../.cache/forms-simulation-result.json',import.meta.url),JSON.stringify(result,null,2));t.diagnostic(JSON.stringify(result));});

test('AI form prediction inherits blank HP and resets nonpersistent forms to the original HP cap',()=>{const raw={...rows('form')[0],hp:'',persist_on_switch:'FALSE'},f=fd.normalize(raw),b=setup(copen(),{forms:new Map([[f.form_id,f]])});const observed=ai.observe(b,'player',{revealFixedMoves:true}),copy=go.activeFighter(observed,'player');go.applyHPDamage(copy,triggerLoss);assert.equal(copy.maxHp,originalCopen.hp);assert.equal(copy.hp,halfHp);assert.equal(go.battleBase(copy).phy_atk,expectedForm.phy_atk);const p=go.previewSwitch(observed,'player',1,'normal');assert.equal(p.teams.player[0].maxHp,originalCopen.hp);assert.equal(p.teams.player[0].form,null);assert.ok(Number.isFinite(p.teams.player[0].hp));assert.equal(active(b).form,undefined);});

test('mirror Copen forecast distinguishes the recipient side even when both have the same name',()=>{const move={...strike,cost:0,power:20},b=setup(copen(),{moves:[move],enemy:[copen()]}),a=active(b),t=active(b,'enemy');a.energy=t.energy=7;t.hp=77;const p=go.previewDamage(b,'player',move);assert.equal(p.formEvents.length,1);assert.equal(p.formEvents[0].side,'enemy');assert.equal(p.actorAfter.form,undefined);assert.equal(p.targetAfter.form.form_id,'copen_true');const score=()=>ai.evaluate(ai.observe(b,'player',{revealFixedMoves:true})).find(c=>c.action.moveId==='attack').score;const enemyGain=score();t.passiveEffects=t.passiveEffects.filter(e=>e.handler!=='form_change');assert.ok(enemyGain<score());});

test('image-only element forms cannot be assigned as HP-triggered passive targets',()=>{const row={...rows('passive').find(r=>r.passive_id==='passive_040'),target_id2:'quantum_fire'};const p=gp.normalize(row,elements,statusIds,types,new Map(forms));assert.ok(p.issues.some(i=>i.field==='target_id2'));});


test('integration: a defense exchange remains dynamic when Copen changes form',()=>{
  const b=setup(),a=active(b),target=active(b,'enemy'),def=effects.get('swap_defenses');
  a.statExchange=go.previewStatExchange(a,target,def,'self').actor.statExchange;
  assert.equal(go.statValue(a,'phy_def'),target.base.phy_def);
  const originalDefense=a.base.phy_def;damage(b,triggerLoss);
  assert.equal(a.form.form_id,'copen_true');
  assert.equal(go.statValue(a,'phy_def'),Math.floor(expectedForm.phy_def*target.base.phy_def/originalDefense));
  a.stages.phy_def=2;
  assert.equal(go.statValue(a,'phy_def'),Math.floor(expectedForm.phy_def*2*target.base.phy_def/originalDefense));
});

test('integration: exchanging a true form clears on switch while the form persists',()=>{
  const b=setup(),a=active(b),target=active(b,'enemy');damage(b,triggerLoss);
  a.statExchange=go.previewStatExchange(a,target,effects.get('swap_defenses'),'self').actor.statExchange;
  assert.equal(go.statValue(a,'phy_def'),target.base.phy_def);
  go.resolveTurn(b,{player:{type:'switch',index:1},enemy:wait});
  assert.equal(a.statExchange,null);assert.equal(a.form.form_id,'copen_true');assert.equal(go.statValue(a,'phy_def'),expectedForm.phy_def);
});

test('integration: AI and damage preview retain both form and exchange without changing live state or RNG',()=>{
  let rolls=0;const b=setup(copen(),{random:()=>{rolls++;return .99;}}),a=active(b);damage(b,triggerLoss);
  a.statExchange=go.previewStatExchange(a,active(b,'enemy'),effects.get('swap_defenses'),'self').actor.statExchange;
  active(b,'enemy').energy=7;
  const before=snap(b),n=rolls,obs=ai.observe(b,'player',{revealFixedMoves:true}),copy=active(obs);
  assert.equal(go.statValue(copy,'phy_def'),go.statValue(a,'phy_def'));
  const forecast=go.previewDamage(b,'enemy',strike);assert.equal(snap(b),before);
  ai.choose(obs,{random:()=>.99});assert.equal(rolls,n);assert.equal(snap(b),before);
  const out=go.resolveTurn(b,{player:wait,enemy:use('attack')});
  const hit=out.events.find(e=>e.type==='move'&&e.side==='enemy');assert.ok(hit);assert.equal(hit.actualDamage,forecast.actualDamage);
});

test('integration: cloned form and exchange snapshots do not share mutable exchange entries',()=>{
  const b=setup(),a=active(b);damage(b,triggerLoss);a.statExchange=go.previewStatExchange(a,active(b,'enemy'),effects.get('swap_defenses'),'self').actor.statExchange;
  const copy=go.cloneFighter(a),original=a.statExchange.phy_def.value;copy.statExchange.phy_def.value=999;
  assert.equal(a.statExchange.phy_def.value,original);assert.equal(a.form.form_id,'copen_true');
});

test('formal form skills stay resolvable when fixture actions use a limited loadout',()=>{
 const character={...originalCopen,skillIds:[...originalCopen.skillIds]},b=setup(character,{forms}),a=active(b),original=[...character.skillIds];
 damage(b,triggerLoss);a.energy=go.MAX_ENERGY;
 const expected=original.map((id,i)=>formRow[fd.skillColumns[i]]||id);
 assert.deepEqual([...go.battleSkills(a)],expected);assert.deepEqual([...a.base.skillIds],original);
 for(const column of fd.skillColumns){const id=formRow[column];if(id){assert.ok(b.skills.has(id));assert.equal(go.checkAction(b,'player',use(id)),'');}}
});
test('catalog completion does not hide a genuinely missing form skill reference',()=>{
 const invalid={...forms.get('copen_true'),skill1:'fixture_missing_form_skill'};
 assert.throws(()=>setup(copen(),{forms:new Map([['copen_true',invalid]])}),/fixture_missing_form_skill/);
});


test('formal Copen attributes override temporary elements according to the current CSV',()=>{
 const b=setup(),a=active(b),before=['light','wind'];a.currentElements=before;
 const expected=[formRow.element_1||before[0],formRow.element_2==='clear'?null:formRow.element_2||before[1]].filter(Boolean);
 damage(b,triggerLoss);assert.deepEqual([...go.currentElements(a)],[...new Set(expected)]);assert.equal(a.form.form_id,'copen_true');
});
