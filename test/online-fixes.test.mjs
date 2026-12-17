import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {loadBattleAdapter} from '../server/battle-adapter.mjs';import {rentalSetupMarkup} from '../online-rental.mjs';
const adapter=loadBattleAdapter(),roster=adapter.eligibleCharacterIds();
for(const side of ['player','enemy'])for(const id of ['skill_000','skill_014','skill_003','skill_001','skill_002'])test(side+' '+id+' animation target follows official move data for both viewers',()=>{
 const session=adapter.createBattle({player:roster.slice(0,3),enemy:roster.slice(3,6),seed:261218}),b=session.battle;
 for(const s of ['player','enemy']){const f=b.teams[s][0];f.base={...f.base,skillIds:[id],evasion_percent:0};f.energy=7;f.hp=Math.max(1,f.maxHp-30);f.passiveEffects=[];}
 const other=side==='player'?'enemy':'player',move=b.skills.get(id),result=session.resolveTurn({[side]:{type:'move',moveId:id},[other]:{type:'move',moveId:'skill_000'}});
 for(const viewer of ['player','enemy']){const actor=viewer===side?'self':'opponent',target=move.category==='attack'||move.target==='enemy'?(actor==='self'?'opponent':'self'):actor;const event=adapter.projectResult(session,result,viewer).events.find(e=>e.type==='move'&&e.side===actor&&e.move===move.name);assert.ok(event);assert.equal(event.animationTarget,target);assert.ok(event.animation);assert.equal(event.target,undefined);assert.equal(event.moveId,undefined);}
});
test('VS6 keeps six public candidates in the lead phase without attaching selection or lead identifiers',()=>{
 const catalog=adapter.lobbyCatalog(),t=catalog.rentalTeams.find(t=>t.formats.includes('vs6')),ids=t.members.slice(0,3).map(c=>c.individual_id),preview=t.members.map(c=>({name:c.name,character_id:c.character_id,imageSrc:c.imageSrc,elements:c.elements}));const room={format:'vs6',you:'host',ownRental:{teamId:t.id,stage:'lead',teamLocked:true,selectionLocked:true},ownTeam:{ids,lead:ids[0]},opponentPreview:preview,ready:{host:false}};
 const html=rentalSetupMarkup(room,catalog,new Map(catalog.elements.map(e=>[e.id,e.name])));assert.equal((html.preview.match(/class="character-card"/g)||[]).length,6);for(const id of ids)assert.equal(html.preview.includes('"'+id+'"'),false);assert.doesNotMatch(html.preview,/先発|選出順|data-online-lead/);
});
test('new rooms clearly default to VS6 six-candidate preview, leaving VS3 an explicit separate choice',()=>{const html=readFileSync(new URL('../online.html',import.meta.url),'utf8');assert.match(html, /data-online-format="vs6" aria-pressed="true"/);assert.match(html,/<option value="vs6" selected>/);assert.match(html,/VS3[^<]*非公開/);});
import {publicEvent} from '../server/public-event.mjs';
for(const reason of ['evaded','passive-immune','blocked','position-miss'])test(reason+' follows offline animation suppression without changing the battle message',()=>{
 const event=publicEvent({type:'move',side:'player',actor:'自分',move:'攻撃',target:'相手',reason},'enemy',{move:{category:'attack',target:'enemy'},animation:{path:'formal.png'}});assert.equal(event.animation,undefined);assert.equal(event.animationTarget,'self');assert.ok(event.text.includes('攻撃'));assert.equal(event.target,undefined);
});
test('animation perspective uses the formal skill target rather than the engine display target name',()=>{
 const raw={type:'move',side:'player',actor:'使用者',target:'相手の名前',move:'自己回復'};const own=publicEvent(raw,'player',{move:{category:'status',target:'self'}}),opponent=publicEvent(raw,'enemy',{move:{category:'status',target:'self'}});assert.equal(own.animationTarget,'self');assert.equal(opponent.animationTarget,'opponent');assert.equal(own.target,undefined);
});
import {rentalView} from '../server/rental-lobby.mjs';
test('VS6 server preview stays byte-identical when the opponent selection order or lead changes',()=>{
 const t=adapter.rentals.catalog().find(t=>t.formats.includes('vs6')),host={seat:'host',rentalId:t.id,rentalLocked:true,selectionLocked:true,setupRevision:2,team:t.ids.slice(0,3),lead:t.ids[0]},guest={seat:'guest',rentalId:t.id,rentalLocked:true,selectionLocked:true,setupRevision:2,team:t.ids.slice(3),lead:t.ids[3]},room={format:'vs6',members:new Map([['host',host],['guest',guest]])};
 const first=rentalView(room,host,adapter);assert.equal(first.opponentPreview.length,6);for(const member of first.opponentPreview)assert.deepEqual(Object.keys(member).sort(),['character_id','elements','imageSrc','name']);guest.team=[t.ids[2],t.ids[0],t.ids[4]];guest.lead=t.ids[4];guest.setupRevision++;assert.deepEqual(rentalView(room,host,adapter),first);
});
test('VS6 server never sends candidates before both team confirmations and sends six before any selection',()=>{
 const t=adapter.rentals.catalog().find(t=>t.formats.includes('vs6')),host={seat:'host',rentalId:t.id,rentalLocked:false,selectionLocked:false,team:[]},guest={seat:'guest',rentalId:t.id,rentalLocked:false,selectionLocked:false,team:[]},room={format:'vs6',members:new Map([['host',host],['guest',guest]])};assert.equal(rentalView(room,host,adapter).opponentPreview,undefined);host.rentalLocked=true;assert.equal(rentalView(room,host,adapter).opponentPreview,undefined);guest.rentalLocked=true;assert.equal(rentalView(room,host,adapter).opponentPreview.length,6);assert.equal(rentalView(room,guest,adapter).opponentPreview.length,6);
});
