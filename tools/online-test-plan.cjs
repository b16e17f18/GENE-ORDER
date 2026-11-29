// Verification-only action script. Reads only that player's public projection/controls.
exports.choose=function(state,controls,side,mode,memo){
 const actions=controls.actions,available=controls.moves.filter(m=>m.available),use=id=>available.some(m=>m.id===id)?{type:'move',moveId:id}:null,dodge=()=>use('skill_000');
 if(mode==='normal'&&state.turn===1){if(side==='player'){const s=actions.find(a=>a.type==='switch'&&a.index===1);if(s)return s;}else return dodge();}
 if(mode==='transform'&&side==='player'&&!memo.transform){if(use('skill_092')){memo.transform=true;return use('skill_092');}if(dodge())return dodge();}
 if(mode==='special'){
  const id=state.self.character_id;
  if(side==='player'&&id==='character_040'){
   if(state.turn===1)return dodge();if(state.turn===2&&use('skill_110'))return use('skill_110');
   if(!memo.status){if(use('skill_112')){memo.status=true;return use('skill_112');}if(dodge())return dodge();}
   if(memo.status){const target=state.ownTeam.find(f=>f.character_id==='character_035');const action=actions.find(a=>a.type==='switch'&&a.index===target?.index);if(action)return action;}
  }
  if(side==='player'&&id==='character_035'&&!memo.transform){if(use('skill_092')){memo.transform=true;return use('skill_092');}if(dodge())return dodge();}
  if(id==='character_043'&&!memo.thunder){if(use('skill_018')){memo.thunder=true;return use('skill_018');}if(dodge())return dodge();}
 }
 const attacks=available.filter(m=>m.category==='attack').sort((a,b)=>b.power*(b.affinity??1)-a.power*(a.affinity??1));
 const effective=attacks.filter(m=>(m.affinity??1)>0);const chosen=effective[0]||attacks[0];return chosen?{type:'move',moveId:chosen.id}:dodge()||actions[0];
};

