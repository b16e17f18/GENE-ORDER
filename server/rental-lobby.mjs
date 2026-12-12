// Preparation state is private per seat. Only gated previews cross to the opponent.
export const RENTAL_COMMANDS=['rental_team','rental_lock','rental_selection','rental_confirm','rental_lead'];
export const newRentalState=()=>({rentalId:null,rentalLocked:false,selectionLocked:false,setupRevision:0});
export function previewOpen(room){return room.members.size===2&&[...room.members.values()].every(peer=>room.format==='vs3'?peer.selectionLocked:peer.rentalLocked);}
export function rentalView(room,peer,adapter){
 const other=room.members.get(peer.seat==='host'?'guest':'host'),open=previewOpen(room);
 const own={teamId:peer.rentalId,teamLocked:peer.rentalLocked,selectionLocked:peer.selectionLocked,revision:peer.setupRevision,
  stage:!peer.rentalId?'team':room.format==='vs6'&&!peer.rentalLocked?'team':room.format==='vs6'&&!open?'waiting':!peer.selectionLocked?'selection':!open?'waiting':'lead'};
 return {format:room.format,ownRental:own,selectionLocked:Object.fromEntries([...room.members].map(([seat,p])=>[seat,!!p.selectionLocked])),teamLocked:Object.fromEntries([...room.members].map(([seat,p])=>[seat,!!p.rentalLocked])),
  ...(open&&other?{opponentPreview:adapter.rentals.preview(room.format==='vs3'?other.team:adapter.rentals.team(other.rentalId,room.format).ids)}:{}),
  connected:Object.fromEntries([...room.members].map(([seat,p])=>[seat,!!p.ws])),reconnectDeadlines:Object.fromEntries([...room.members].filter(([,p])=>p.deadline).map(([seat,p])=>[seat,p.deadline]))};
}
export function prepareRental(room,peer,input,adapter){
 if(input.setupRevision!==peer.setupRevision)throw Error('STALE_SETUP');
 if([...room.members.values()].some(p=>p.deadline))throw Error('LOBBY_PAUSED');
 const rental=adapter.rentals,open=previewOpen(room);
 switch(input.type){
  case 'rental_team':
   if(peer.rentalLocked||peer.selectionLocked)throw Error('SELECTION_LOCKED');
   rental.team(input.teamId,room.format);peer.rentalId=input.teamId;peer.team=[];peer.lead=null;break;
  case 'rental_lock':
   if(room.format!=='vs6'||peer.rentalLocked)throw Error('WRONG_PHASE');
   rental.team(peer.rentalId,room.format);peer.rentalLocked=true;break;
  case 'rental_selection':
   if(peer.selectionLocked)throw Error('SELECTION_LOCKED');
   if(room.format==='vs6'&&!open)throw Error('WRONG_PHASE');
   rental.selection(peer.rentalId,input.ids,null,{format:room.format,partial:true,requireLead:false});peer.team=[...input.ids];peer.lead=null;break;
  case 'rental_confirm':
   if(peer.selectionLocked)throw Error('SELECTION_LOCKED');
   if(room.format==='vs6'&&!open)throw Error('WRONG_PHASE');
   rental.selection(peer.rentalId,peer.team,null,{format:room.format,requireLead:false});peer.selectionLocked=true;peer.rentalLocked=true;break;
  case 'rental_lead':
   if(!peer.selectionLocked||!open)throw Error('WRONG_PHASE');
   rental.selection(peer.rentalId,peer.team,input.lead,{format:room.format});peer.lead=input.lead;break;
  default:throw Error('INVALID_MESSAGE');
 }
 peer.ready=false;peer.setupRevision++;
}
export function validateRentalReady(room,peer,input,adapter){
 if(input.setupRevision!==peer.setupRevision)throw Error('STALE_SETUP');
 if([...room.members.values()].some(p=>p.deadline))throw Error('LOBBY_PAUSED');
 if(input.ready){if(!peer.selectionLocked||!previewOpen(room))throw Error('WRONG_PHASE');adapter.rentals.selection(peer.rentalId,peer.team,peer.lead,{format:room.format});}
}
