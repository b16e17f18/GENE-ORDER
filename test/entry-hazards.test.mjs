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

const contract=get('geneOrderEntryFields'),gp=get('geneOrderPassives');
const entryIds=['damage','stat','en','status','heal'].map(s=>'field_entry_'+s),hit={...strike,cost:0};
const gene=(id,patch={})=>base({character_id:id,name:id,skillIds:['attack'],...patch});
function board(options={}){const b=make({moves:[hit],player:[gene('p0'),gene('p1'),gene('p2')],enemy:[gene('e0',{hp:2000}),gene('e1',{hp:2000}),gene('e2',{hp:2000})],...options});for(const side of ['player','enemy'])for(const f of b.teams[side])f.energy=5;return b;}
const cast=(b,p=wait,e=wait)=>go.resolveTurn(b,{player:p,enemy:e});
const swap=(b,index=1,side='player')=>cast(b,side==='player'?{type:'switch',index}:wait,side==='enemy'?{type:'switch',index}:wait);
const put=(b,id,patch={},owner='player')=>go.installField(b,owner,{...b.battleEffects.get(id),field_target:'self',...patch},[]);
function passive(f,specs){const row={passive_id:'fixture',name:'検証'};specs.forEach(([type,target,value,condition=''],i)=>Object.assign(row,{['passive_type'+(i+1)]:type,['target_id'+(i+1)]:target,['value'+(i+1)]:String(value),['condition'+(i+1)]:condition}));const p=gp.normalize(row,elements,statusIds,types,defenses);assert.equal(p.status,'implemented',JSON.stringify(p.issues));f.passive=p;f.passiveEffects=p.effects;return p;}
const timed=(f,id,turn=1)=>{const d=effects.get(id);f.timedEffects.set(id,{id,definition:d,createdTurn:turn,starts:turn,expires:turn+d.turn});};
const snap=b=>JSON.stringify(b,(_,v)=>Object.prototype.toString.call(v)==='[object Map]'?[...v]:Object.prototype.toString.call(v)==='[object Set]'?[...v]:v);

test('five generic definitions retain optional target_stat with hazard metadata and stay unassigned to formal skills',()=>{
 assert.equal(read('data/battle_effect.csv').split(/\r?\n/)[0].split(',').at(-1),'hazard_type');for(const id of entryIds){const d=defenses.get(id);assert.ok(contract.spec(d));assert.deepEqual([...contract.issues(d,[...effects.values()])],[]);assert.ok(go.isFieldKind(go.battleEffectKind(d)));for(const move of skills.values())assert.ok(!go.moveEffects(move).some(e=>e.id===id));}
});
test('installation and residence never trigger entry damage; normal switch triggers once with max-HP rounding',()=>{
 const b=board(),to=b.teams.player[1];to.hp=to.maxHp=205;put(b,'field_entry_damage');assert.equal(active(b).hp,200);cast(b);assert.equal(active(b).hp,200);const out=swap(b);assert.equal(to.hp,184);assert.equal(out.events.filter(e=>e.type==='entry-damage').length,1);cast(b);assert.equal(to.hp,184);
});
for(const destination of ['self','enemy','both'])test('explicit field_target='+destination+' controls entrants rather than the skill target',()=>{
 const b=board();go.installField(b,'player',{...defenses.get('field_entry_en'),field_target:destination,damage_value:-2},[]);swap(b);assert.equal(active(b).energy,destination==='enemy'?5:3);swap(b,1,'enemy');assert.equal(active(b,'enemy').energy,destination==='self'?5:3);
});
for(const rate of [0,10,100,150])test('entry damage '+rate+'% is environmental, bypasses immunity/absorption/reflect/decoy and does not heal the attacker',()=>{
 const b=board({manualSwitches:true}),f=b.teams.player[1];passive(f,[['element_immunity','except:fire|wind',1],['element_absorb','water',.25],['contact_damage_reflect','physical',.5]]);put(b,'field_entry_damage',{damage_value:rate});const hp=active(b,'enemy').hp,out=swap(b);assert.equal(f.hp,Math.max(0,200-Math.round(200*rate/100)));assert.equal(active(b,'enemy').hp,hp);assert.equal(out.events.some(e=>['reflected','absorbed'].includes(e.type)),false);assert.equal(out.events.filter(e=>e.type==='faint').length,rate>=100?1:0);assert.equal(!!out.pendingSwitch,rate>=100);
});
for(const modifier of ['hp_recovery_50','hp_recovery_0','hp_recovery_150','hp_recovery_200'])test('entry healing uses '+modifier+' and never exceeds maximum HP',()=>{
 const b=board(),f=b.teams.player[1];f.hp=190;timed(f,modifier);put(b,'field_entry_heal',{damage_value:10});const expected=Math.min(10,Math.floor(20*effects.get(modifier).damage_value)),out=swap(b);assert.equal(f.hp,190+expected);assert.equal(out.events.find(e=>e.type==='entry-heal').recovered,expected);
});
for(const amount of [-20,-2,0,2,20])test('entry EN delta '+amount+' uses current EN with existing caps',()=>{
 const b=board(),f=b.teams.player[1];put(b,'field_entry_en',{damage_value:amount});const out=swap(b);assert.equal(f.energy,Math.max(0,Math.min(7,5+amount)));assert.equal(out.events.find(e=>e.type==='entry-energy').delta,f.energy-5);
});
for(const stat of ['phy_atk','phy_def','sp_atk','sp_def','speed'])for(const delta of [-2,2])test('entry stat '+stat+' '+delta+' uses the common rank clamp',()=>{
 const b=board(),f=b.teams.player[1];f.stages[stat]=delta>0?5:-5;put(b,'field_entry_stat',{target_stat:stat,damage_value:delta});swap(b);assert.equal(f.stages[stat],delta>0?6:-6);
});
test('rank inversion happens before protection and source immunity, with owner-side semantics',()=>{
 for(const owner of ['player','enemy']){const b=board(),f=b.teams.player[1];passive(f,[['stat_stage_change_invert','all',1],['debuff_immunity','all',1]]);put(b,'field_entry_stat',{damage_value:2,field_target:owner==='player'?'self':'enemy'},owner);swap(b);assert.equal(f.stages.phy_def,owner==='player'?-2:0);}
});
test('stage protections distinguish owner side and survive the field owner departure or KO',()=>{
 for(const owner of ['player','enemy']){const b=board(),f=b.teams.player[1],d={...effects.get('stat_protect_down'),change_source:'enemy'};f.timedEffects.set('guard',{id:'guard',definition:d,starts:1,expires:4,createdTurn:1});put(b,'field_entry_stat',{damage_value:-1,field_target:owner==='player'?'self':'enemy'},owner);if(owner==='enemy'){active(b,'enemy').hp=0;active(b,'enemy').fainted=true;b.active.enemy=1;}swap(b);assert.equal(f.stages.phy_def,owner==='enemy'?0:-1);}
});
for(const status of contract.statuses)test('entry '+status+' uses its official definition and does not affect reserves',()=>{
 const b=board(),f=b.teams.player[1];put(b,'field_entry_status',{target_stat:status});const out=swap(b),applied=out.events.find(e=>e.type==='status-applied');assert.ok(applied);assert.equal(applied.turns,effects.get(status).turn);assert.ok(f.statuses.some(e=>e.definition.effect_id===status));assert.equal(b.teams.player[2].statuses.length,0);
});
for(const blocker of ['passive','prevention'])test('entry status respects '+blocker+' and applies no duplicate on-status reactions',()=>{
 const b=board(),f=b.teams.player[1];passive(f,blocker==='passive'?[['status_immunity','all',1],['on_status_stat_stage','pa',1,'all']]:[['on_status_stat_stage','pa',1,'all']]);if(blocker==='prevention')timed(f,'status_prevent_all');put(b,'field_entry_status');swap(b);assert.equal(f.statuses.length,0);assert.equal(f.stages.phy_atk,0);
});
test('entry passive and replacement EN happen before entry effects; fields installed by this entry wait for later entrants',()=>{
 const b=board(),f=b.teams.player[1];passive(f,[['on_entry_stat_stage','pd',2],['on_entry_field_effect','field_entry_damage',1]]);put(b,'field_entry_stat',{damage_value:-1});const out=swap(b);assert.equal(f.stages.phy_def,1);assert.equal(f.hp,200);assert.equal(out.events.some(e=>e.type==='entry-damage'),false);assert.ok(b.fields.enemy.has('field_entry_damage'));
 const c=board(),next=c.teams.player[1];passive(next,[['on_enemy_ko_en_restore','en',2]]);next.energy=1;put(c,'field_entry_en',{damage_value:-1});active(c).hp=1;active(c).statuses=[{definition:effects.get('poison'),turns:2}];cast(c);assert.equal(active(c),next);assert.equal(next.energy,2);
});
test('damage ordering crosses local/shared maps; refresh retains order and a lethal field stops later heals',()=>{
 const b=board({manualSwitches:true});put(b,'field_entry_heal',{damage_value:100,field_target:'both'});put(b,'field_entry_damage',{damage_value:100});put(b,'field_entry_heal',{damage_value:100,field_target:'both'});const out=swap(b);assert.deepEqual(Array.from(out.events.filter(e=>['entry-heal','entry-damage'].includes(e.type)),e=>e.type),['entry-heal','entry-damage']);assert.equal(b.teams.player[1].hp,0);assert.ok(out.pendingSwitch);assert.equal(b.fields.shared.size,1);
 const c=board({manualSwitches:true});put(c,'field_entry_damage',{damage_value:100});put(c,'field_entry_heal',{damage_value:100});const events=swap(c).events;assert.equal(events.some(e=>e.type==='entry-heal'),false);
});
test('midturn hazard KO yields a fresh replacement, resumes the enemy action, and records each entrance once',()=>{
 const b=board({manualSwitches:true}),first=b.teams.player[1],second=b.teams.player[2];first.hp=50;put(b,'field_entry_damage',{damage_value:50});let out=cast(b,{type:'switch',index:1},use('attack'));assert.ok(out.pendingSwitch);assert.equal(out.pendingSwitch.side,'player');assert.equal(out.events.filter(e=>e.type==='entry-damage').length,1);assert.equal(first.fainted,true);assert.equal(out.events.some(e=>e.type==='move'),false);out=go.continueSwitch(b,'player',2);assert.equal(out.pendingSwitch,null);assert.equal(b.turn,2);assert.equal(out.events.filter(e=>e.type==='entry-damage').length,1);assert.ok(second.hp<100);assert.equal(second.enteredTurn,1);assert.ok(out.events.some(e=>e.type==='move'&&e.side==='enemy'));
});
test('automatic hazard replacements consume living reserves and finish instead of looping',()=>{
 const b=board();put(b,'field_entry_damage',{damage_value:100});const out=swap(b);assert.equal(b.winner,'enemy');assert.equal(out.events.filter(e=>e.type==='entry-damage').length,3);assert.equal(out.events.filter(e=>e.type==='faint').length,3);assert.equal(out.events.filter(e=>e.type==='win').length,1);
});
test('simultaneous replacement hazard KOs produce a draw after both entry batches',()=>{
 const b=board();for(const side of ['player','enemy']){b.teams[side].splice(2);active(b,side).hp=1;active(b,side).statuses=[{definition:effects.get('poison'),turns:2}];}put(b,'field_entry_damage',{damage_value:100,field_target:'both'});const out=cast(b);assert.equal(b.winner,'draw');assert.equal(out.events.filter(e=>e.type==='entry-damage').length,2);assert.equal(out.events.filter(e=>e.type==='draw').length,1);
});
for(const category of ['attack','status'])test(category+' post-move switching triggers entry fields',()=>{
 const move={...hit,skill_id:'pivot',category,power:category==='attack'?40:0,battle_effect1:'switch_after_attack',battle_effect_chance1:100},b=board({moves:[hit,move]});b.teams.player[0].base.skillIds=['attack','pivot'];put(b,'field_entry_en',{damage_value:-2});const out=cast(b,{type:'move',moveId:'pivot',switchIndex:1});assert.equal(active(b).base.character_id,'p1');assert.equal(active(b).energy,3);assert.equal(out.events.filter(e=>e.type==='entry-energy').length,1);
});
test('transformation does not trigger entry fields or change the field owner',()=>{
 const b=board();put(b,'field_entry_damage');const f=active(b),hp=f.hp;Object.assign(f,go.transformedFighter(f,active(b,'enemy')));assert.equal(f.hp,hp);assert.equal(b.fields.player.get('field_entry_damage').sourceSide,'player');assert.equal(b.fields.player.size,1);
});
test('Bashosen clearing removes entry fields but not individual conditions, and reapplication only refreshes duration',()=>{
 const b=board();const first=put(b,'field_entry_damage',{field_target:'both'});cast(b);const fresh=put(b,'field_entry_damage',{field_target:'both'});assert.equal(fresh.placementOrder,first.placementOrder);assert.equal(fresh.expires,b.turn+3);assert.equal(b.fields.shared.size,1);const removed=go.clearFields(b,'enemy');assert.ok(removed.includes('登場時HPダメージ'));assert.equal(go.entryFields(b,'player').length,0);
});
test('switch preview includes status, HP and EN effects without changing any real fighter or RNG',()=>{
 let rolls=0;const b=board({random:()=>{rolls++;return .99;}});for(const id of entryIds)put(b,id);const before=snap(b),p=go.previewSwitch(b,'player',1,'normal');assert.ok(active(p).statuses.some(s=>s.definition.effect_id==='poison'));assert.equal(active(p).stages.phy_def,-1);assert.equal(active(p).energy,4);assert.equal(snap(b),before);assert.equal(rolls,0);
});
test('AI ranks a safe reserve over one killed on entry and does not inspect opponent reserves for field value',()=>{
 const b=board();b.teams.player[1].hp=1;put(b,'field_entry_damage',{damage_value:50});b.pendingSwitch={side:'player',reason:'replacement',candidates:[1,2]};const before=snap(b),choice=ai.choose(ai.observe(b,'player'));assert.equal(choice.action.index,2);assert.ok(choice.candidates.find(c=>c.action.index===1).fatal);assert.equal(snap(b),before);
});

for(const duration of [1,2,4])test('duration '+duration+' refreshes and expires without triggering on residents',()=>{
 const b=board();put(b,'field_entry_damage',{turn:duration});for(let i=0;i<duration;i++){assert.equal(go.entryFields(b,'player').length,1);cast(b);assert.equal(active(b).hp,200);}assert.equal(go.entryFields(b,'player').length,0);swap(b);assert.equal(active(b).hp,200);
});
test('entry damage can trigger the formal Copen HP form, using the shared HP-decrease path',()=>{
 const species=get('masterIdLookup')(rows('species'),'species_id'),character=get('normalizeCharacter')(rows('character').find(r=>r.character_id==='character_040'),elements,species),forms=new Map(rows('form').map(get('geneOrderFormData').normalize).map(d=>[d.form_id,d])),b=board({forms,player:[gene('p0'),{...character,skillIds:['attack']},gene('p2')]}),f=b.teams.player[1];f.hp=Math.ceil(f.maxHp*.55);put(b,'field_entry_damage',{damage_value:10});swap(b);assert.equal(f.form.form_id,'copen_true');assert.ok(f.hp>0);
});
test('relay switching preserves its rank/decoy rules before applying environment damage',()=>{
 const relay=[...defenses.values()].find(d=>go.battleEffectKind(d)==='relay'),move={...hit,skill_id:'relay',category:'status',power:0,battle_effect1:relay.battle_effect_id,battle_effect_chance1:100},b=board({moves:[hit,move]});active(b).base.skillIds.push('relay');active(b).stages.speed=2;active(b).decoy={hp:100,maxHp:100};put(b,'field_entry_damage',{damage_value:10});const out=cast(b,{type:'move',moveId:'relay',switchIndex:1});assert.equal(active(b).stages.speed,2);assert.equal(active(b).decoy.hp,100);assert.equal(active(b).hp,180);assert.equal(out.events.filter(e=>e.type==='entry-damage').length,1);
});
for(const patch of [{turn:0},{turn:1.5},{field_target:'invalid'},{damage_value:-1},{damage_type:'none'},{target_stat:'sp_def'},{start_delay:-1}])test('invalid entry damage settings are rejected '+JSON.stringify(patch),()=>{
 const d={...defenses.get('field_entry_damage'),...patch};assert.ok(contract.issues(d,[...effects.values()]).length);assert.equal(go.battleEffectKind(d),null);
});
for(const [kind,patch]of [['stat',{target_stat:'hp'}],['stat',{damage_value:7}],['stat',{damage_value:1.5}],['en',{damage_value:1.5}],['status',{target_stat:'missing'}],['status',{target_stat:'poison',damage_value:1}]])test('invalid '+kind+' settings are rejected '+JSON.stringify(patch),()=>assert.ok(contract.issues({...defenses.get('field_entry_'+kind),...patch},[...effects.values()]).length));
test('AI evaluates installation and removal with public profiles while keeping state and RNG unchanged',()=>{
 let rolls=0;const m={...hit,skill_id:'field',category:'status',power:0,battle_effect1:'field_entry_damage',battle_effect_chance1:100},b=board({moves:[hit,m],random:()=>{rolls++;return .99;}});active(b).base.skillIds=['field'];const before=snap(b),view=ai.observe(b,'player'),score=ai.evaluate(view).find(c=>c.action.moveId==='field').score;assert.ok(Number.isFinite(score));assert.equal(view.teams.enemy.length,1);assert.equal(snap(b),before);assert.equal(rolls,0);
});

test('a KO pivot without entry hazards retains the original end-of-turn replacement timing',()=>{
 const move={...hit,skill_id:'pivot_ko',power:99999,battle_effect1:'switch_after_attack',battle_effect_chance1:100},b=board({moves:[hit,move],manualSwitches:true});active(b).base.skillIds.push(move.skill_id);const from=active(b,'enemy');const out=cast(b,{type:'move',moveId:move.skill_id,switchIndex:1});assert.ok(from.fainted);assert.ok(out.pendingSwitch);assert.equal(out.pendingSwitch.side,'enemy');assert.ok(out.events.some(e=>e.type==='energy'),'ordinary turn-end recovery must precede non-hazard replacement');
});
