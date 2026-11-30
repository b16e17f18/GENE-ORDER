// Audio is local presentation only, independent of the authoritative battle RNG.
export function createOnlineBattleMusic(api=globalThis.geneOrderBattleBgm,{random=Math.random}={}) {
  const map=new Map();api.register(map);
  let enabled=true,battleId=null,track='';
  const retry=()=>{if(enabled&&battleId&&track)api.play(track,map);};
  return {
    get enabled(){return enabled;},
    prime(){if(enabled)api.prime();},
    start(id){if(battleId!==id){if(battleId)api.stop();battleId=id;track=api.choose(map,random);}retry();},
    setEnabled(value){enabled=!!value;if(enabled)retry();else api.stop();},
    retry,
    leave(){api.stop();battleId=null;track='';},
  };
}
