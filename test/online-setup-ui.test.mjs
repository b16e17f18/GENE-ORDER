import test from 'node:test';
import assert from 'node:assert/strict';
import '../data-validation.js';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';
import {onlineInspectMarkup} from '../online-battle-markup.mjs';
import {rentalSetupMarkup} from '../online-rental.mjs';
const bars=globalThis.geneOrderStatBars;
for(const [base,value,expected]of [[100,130,{base:40,bonus:15,penalty:0,current:55}],[100,70,{base:25,bonus:0,penalty:15,current:25}],[100,100,{base:40,bonus:0,penalty:0,current:40}],[100,999,{base:40,bonus:60,penalty:0,current:100}],[999,0,{base:0,bonus:0,penalty:100,current:0}]])test('comparison segments '+base+' to '+value,()=>{
 const result=bars.segments('phy_atk',base,value);assert.deepEqual(result,expected);const html=bars.markup(result);assert.equal(html.includes('bonus-fill'),expected.bonus>0);assert.equal(html.includes('penalty-fill'),expected.penalty>0);assert.equal(html.includes(String(value)+'px'),false);
});
test('display scale follows the existing encyclopedia offsets and graph spans',()=>{assert.equal(bars.percent('phy_atk',220),100);assert.equal(bars.percent('hp',275),100);assert.equal(bars.percent('regen_value',50),100);assert.equal(bars.percent('phy_atk',20),0);assert.equal(bars.markup({base:200,bonus:0,penalty:0,current:200}),'');});
test('raw current form basis excludes training, and copied appearance selects its raw form rather than the actor species',()=>{
 const original={phy_atk:100},fighter={base:{phy_atk:120},form:{definition:{overrides:{phy_atk:150}},base:{phy_atk:170}}};assert.equal(bars.baseProfile(fighter,original).phy_atk,150);
 fighter.transform={targetId:'copied',appearance:{image:'copied_true'},base:{phy_atk:390}};assert.equal(bars.baseProfile(fighter,{phy_atk:300},[{character_id:'copied',image_id:'copied_true',overrides:{phy_atk:350}}]).phy_atk,350);assert.equal(fighter.form.base.phy_atk,170);
});
const adapter=loadBattleAdapter();
test('rental training gains and reductions are returned as display geometry using each original species',()=>{
 for(const team of adapter.rentals.catalog())for(const member of team.members.filter(Boolean)){for(const stat of Object.keys(member.stats)){const bar=member.statBars[stat];assert.deepEqual(Object.keys(bar).sort(),['base','bonus','current','penalty']);assert.ok(Object.values(bar).every(v=>Number.isInteger(v)&&v>=0&&v<=100));}}
});
test('server projects public integer geometry only; stage/status/form changes update it without modifying combat state',()=>{
 const session=adapter.createBattle({player:adapter.eligibleCharacterIds().slice(0,3),enemy:adapter.eligibleCharacterIds().slice(3,6),seed:177}),battle=session.battle,f=battle.teams.enemy[0];
 const base=adapter.initialView(session,'player');f.stages.phy_atk=-2;const down=adapter.initialView(session,'player');assert.ok(down.opponent.statBars.phy_atk.penalty>base.opponent.statBars.phy_atk.penalty);f.stages.phy_atk=2;const up=adapter.initialView(session,'player');assert.ok(up.opponent.statBars.phy_atk.bonus>base.opponent.statBars.phy_atk.bonus);
 f.statuses.push({definition:battle.effects.get('burn'),turns:3});const burn=adapter.initialView(session,'player');assert.notDeepEqual(burn.opponent.statBars.phy_atk,up.opponent.statBars.phy_atk);f.statuses=[];assert.deepEqual(adapter.initialView(session,'player').opponent.statBars,up.opponent.statBars);
 const before=JSON.stringify(battle,(_,v)=>v instanceof Map?[...v]:v),rng=session.randomState(),view=adapter.initialView(session,'player');for(const key of ['stats','baseStats','passive','skills','individual_id','stages','hp','energy'])assert.equal(view.opponent[key],undefined,key);for(const bar of Object.values(view.opponent.statBars))assert.ok(Object.values(bar).every(v=>Number.isInteger(v)&&v>=0&&v<=100));
 const html=onlineInspectMarkup(view.opponent,false,'無');assert.match(html,/detail-stat-track/);assert.doesNotMatch(html,/data-own-value|detail-stat-value|data-value=|title=/);assert.equal(JSON.stringify(battle,(_,v)=>v instanceof Map?[...v]:v),before);assert.deepEqual(session.randomState(),rng);
 const self=adapter.initialView(session,'enemy');assert.equal(self.self.stats.phy_atk,f.base.phy_atk*2);assert.match(onlineInspectMarkup(self.self,true,'無'),/data-own-value/);
});
const member=id=>({individual_id:id,name:'長い名前のジーン'+id,elements:['fire'],imageSrc:'image.png'}),teams=Array.from({length:5},(_,i)=>({id:'t'+i,name:'チーム'+i,description:'説明',formats:['vs3','vs6'],members:Array.from({length:6},(_,j)=>member(i+'_'+j))})),catalog={rentalTeams:teams},elements=new Map([['fire','火']]);
const room=(format,stage,patch={})=>({format,you:'host',ready:{host:false},ownRental:{teamId:'t0',stage,selectionLocked:stage==='lead',teamLocked:format==='vs6'&&stage!=='team'},ownTeam:{ids:['0_0','0_1','0_2'],lead:'0_0'},...patch});
for(const format of ['vs3','vs6'])test(format+' renders only the server-authorized step, with one dynamic team and isolated detail controls',()=>{
 const team=rentalSetupMarkup(room(format,'team'),catalog,elements,{teamId:'t3'});assert.equal(team.screen,'team');assert.match(team.rentals,/4／5/);assert.match(team.rentals,/チーム3/);assert.doesNotMatch(team.rentals,/チーム0|このチームを使う/);assert.equal((team.rentals.match(/data-rental-inspect=/g)||[]).length,6);assert.equal(team.roster,'');
 const waiting=rentalSetupMarkup(room(format,'waiting'),catalog,elements);assert.equal(waiting.preview,'');assert.equal(waiting.rentals,'');assert.equal(waiting.roster,'');
 const choice=rentalSetupMarkup(room(format,'selection',{ownTeam:{ids:['0_2','0_0'],lead:null},...(format==='vs6'?{opponentPreview:teams[1].members}:{})}),catalog,elements);assert.equal(choice.screen,'selection');assert.equal((choice.roster.match(/aria-pressed="true"/g)||[]).length,2);assert.match(choice.roster,/✓ 1/);assert.match(choice.roster,/✓ 2/);assert.equal(choice.selected,'');assert.equal(choice.preview.includes('相手の候補6体'),format==='vs6');
 const lead=rentalSetupMarkup(room(format,'lead',{opponentPreview:teams[1].members}),catalog,elements);assert.equal((lead.selected.match(/data-online-lead=/g)||[]).length,3);assert.equal((lead.selected.match(/>先発</g)||[]).length,1);assert.equal(lead.roster,'');assert.equal(lead.rentals,'');
 const ready=rentalSetupMarkup(room(format,'lead',{ready:{host:true},opponentPreview:teams[1].members}),catalog,elements);assert.equal(ready.screen,'ready');assert.equal(ready.selected,'');assert.equal(ready.preview,'');
});
