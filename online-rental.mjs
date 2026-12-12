import {escapeOnline as esc,onlineInspectMarkup,onlineEnergyBadge,onlineStatText} from './online-battle-markup.mjs';
import {attributes} from './online-battle-view.mjs?phase=5a';
export function rentalSetupModel(room,catalog){
 const own=room?.ownRental??{},rental=catalog?.rentalTeams?.find(t=>t.id===own.teamId),ids=room?.ownTeam?.ids??[],open=Array.isArray(room?.opponentPreview);
 return {own,rental,ids,open,canPick:!!rental&&!own.selectionLocked&&(room.format==='vs3'||open),canLead:!!own.selectionLocked&&open,
  canConfirm:!!rental&&!own.selectionLocked&&ids.length===3&&(room.format==='vs3'||open),canReady:!!own.selectionLocked&&open&&ids.length===3&&ids.includes(room?.ownTeam?.lead)};
}
const picture=c=>'<div class="card-image-frame"><img src="'+esc(c.imageSrc)+'" alt="'+esc(c.name)+'"></div>';
const caption=(c,elements)=>'<div class="card-topline"><span class="card-name">'+esc(c.name)+'</span><span class="go-card-attributes">'+attributes(c.elements,elements)+'</span></div>';
export function rentalSetupMarkup(room,catalog,elements){
 const m=rentalSetupModel(room,catalog),lead=room.ownTeam?.lead;
 const rentals=catalog.rentalTeams.map(t=>'<article class="character-card online-rental-team '+(t.id===m.own.teamId?'is-selected':'')+'"><h3>'+esc(t.name)+'</h3><p>'+esc(t.description)+'</p><div class="online-rental-members">'+t.members.map((c,i)=>c?'<button class="small-button online-rental-member" type="button" data-rental-inspect="'+esc(c.individual_id)+'">'+picture(c)+caption(c,elements)+'</button>':'<span>個体'+(i+1)+'：設定不備</span>').join('')+'</div><button class="primary-button" type="button" data-rental-team="'+esc(t.id)+'" '+(m.own.teamLocked||!t.formats.includes(room.format)?'disabled':'')+'>'+(t.id===m.own.teamId?'選択中':'このチームを使う')+'</button>'+(!t.formats.includes(room.format)?'<p class="command-note">'+esc(t.errors.join('／')||'この形式の人数条件を満たしません')+'</p>':'')+'</article>').join('');
 const roster=(m.rental?.members??[]).filter(Boolean).map(c=>'<article class="character-card '+(m.ids.includes(c.individual_id)?'is-selected':'')+'"><button class="card-select-button" type="button" data-online-pick="'+esc(c.individual_id)+'" '+(!m.canPick||!m.ids.includes(c.individual_id)&&m.ids.length>=3?'disabled':'')+'>'+caption(c,elements)+picture(c)+(m.ids.includes(c.individual_id)?'<strong>選出中</strong>':'')+'</button><button class="detail-button" type="button" data-rental-inspect="'+esc(c.individual_id)+'">詳細</button></article>').join('');
 const selected=m.ids.map(id=>{const c=m.rental?.members.find(c=>c?.individual_id===id);return '<div class="selected-slot is-filled"><strong>'+esc(c?.name)+(id===lead?'（先発）':'')+'</strong><div class="setup-actions"><button class="small-button" type="button" data-online-lead="'+esc(id)+'" '+(!m.canLead||id===lead?'disabled':'')+'>先発にする</button><button class="small-button" type="button" data-online-remove="'+esc(id)+'" '+(!m.canPick?'disabled':'')+'>外す</button></div></div>';}).join('')||'<div class="selected-slot">未選出</div>';
 const preview=m.open?'<h3>相手の'+(room.format==='vs3'?'選出3体':'候補6体')+'</h3><div class="online-rental-members">'+room.opponentPreview.map(c=>'<div class="character-card">'+picture(c)+caption(c,elements)+'</div>').join('')+'</div>':'<p>相手のチーム・選出はまだ公開されていません。</p>';
 const stage=m.own.stage==='team'?'レンタルチームを選択してください。':m.own.stage==='waiting'?'相手の確定を待っています。':m.own.stage==='lead'?'選出済みの3体から先発を指定し、準備完了してください。':'チームから3体を選出し、確定してください。';
 return {rentals,roster,selected,preview,stage};
}
export function rentalInspectMarkup(c,elements){
 const stages=Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed'].map(s=>[s,0]));
 return onlineInspectMarkup({...c,stages},true,attributes(c.elements,elements)).replace('data-online-inspect-back','data-rental-detail-close')+
  '<div class="dex-data-row"><span>最大HP</span><strong>'+esc(c.hp)+'</strong></div><div class="dex-data-row"><span>遺伝子補助</span><strong>'+esc(c.orderName)+'</strong></div><section class="detail-skills"><div class="detail-section-title">設定技</div>'+c.skills.map(s=>'<article class="detail-skill-card"><strong>'+esc(s.name)+'</strong><div class="detail-skill-badges">'+attributes(s.elements,elements)+onlineEnergyBadge(s.cost)+'<span>'+esc(s.category==='status'?'変化':s.attack_type==='physical'?'物理':'特殊')+'</span><span>威力 '+esc(s.power)+'</span></div><p>'+esc(onlineStatText(s.text))+'</p></article>').join('')+'</section>';
}
