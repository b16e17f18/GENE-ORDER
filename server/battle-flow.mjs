// Owns network turn gates, not combat rules. Every mutation runs through the adapter.
export class BattleFlow {
  constructor(adapter,session,id,emit,onFinish=()=>{},onAbort=()=>{}) {
    Object.assign(this,{adapter,session,id,emit,onFinish,onAbort,phase:'playback',revision:0});
    this.selected=new Map();this.acks=new Set();this.held={player:[],enemy:[]};this.paused=false;
    this.visible=Object.fromEntries(['player','enemy'].map(side=>[side,adapter.initialView(session,side)]));
  }
  packet(type,payload={}) { return {type,battle_id:this.id,revision:this.revision,turn:this.session.battle.turn,...payload}; }
  outcome(side) { const winner=this.session.battle.winner;return winner==='draw'?'draw':winner===side?'win':'lose'; }
  prompt(side) {
    const pending=this.session.battle.pendingSwitch;
    return this.packet('battle_prompt',{phase:this.phase,selected:{self:this.selected.has(side),opponent:this.selected.has(side==='player'?'enemy':'player')},
      ...(this.phase==='choice'&&!this.selected.has(side)?{controls:this.adapter.controls(this.session,side)}:{}),
      ...(this.phase==='replacement'&&pending?.side===side?{replacement:{reason:pending.reason,candidates:pending.candidates.map(index=>{
        const f=this.session.battle.teams[side][index];return {index,name:f.base.name,character_id:f.base.character_id,hp:f.hp,maxHp:f.maxHp};
      })}}:{})});
  }
  refreshRevision() {this.revision++;}
  setPaused(value) {
    if(this.paused!==value){this.paused=value;this.revision++;}
  }
  restore(side) {
    return this.packet('battle_restored',{state:structuredClone(this.visible[side]),prompt:this.prompt(side),paused:this.paused,
      ackRequired:this.phase==='playback'&&!this.acks.has(side),...(this.phase==='finished'?{result:this.outcome(side)}:{})});
  }
  notify() { for(const side of ['player','enemy'])this.emit(side,this.prompt(side)); }
  require(ok,code) {if(!ok)throw Error(code);}
  command(side,input) {
    this.require(!this.paused,'BATTLE_PAUSED');
    this.require(input.battle_id===this.id,'WRONG_BATTLE');
    this.require(!['finished','aborted'].includes(this.phase),'BATTLE_FINISHED');
    this.require(input.revision===this.revision,'STALE_REVISION');
    if(input.type==='battle_ack') {
      this.require(this.phase==='playback','WRONG_PHASE');this.require(!this.acks.has(side),'DUPLICATE_ACK');this.acks.add(side);
      if(this.acks.size!==2)return;
      this.acks.clear();
      if(this.session.battle.winner){this.finish();return;}
      this.phase=this.session.battle.pendingSwitch?'replacement':'choice';
      if(this.phase==='replacement')this.revision++;
      this.selected.clear();this.notify();return;
    }
    this.require(input.turn===this.session.battle.turn,'WRONG_TURN');
    if(input.type==='action') {
      this.require(this.phase==='choice','WRONG_PHASE');this.require(!this.selected.has(side),'ACTION_LOCKED');
      let reason;try{reason=this.session.checkAction(side,input.action);}catch{reason='invalid';}
      this.require(!reason,'ILLEGAL_ACTION');this.selected.set(side,structuredClone(input.action));this.notify();
      if(this.selected.size===2)this.run(()=>this.session.resolveTurn(Object.fromEntries(this.selected)));
      return;
    }
    this.require(input.type==='replace'&&this.phase==='replacement','WRONG_PHASE');
    const pending=this.session.battle.pendingSwitch;
    this.require(pending?.side===side&&Number.isSafeInteger(input.index)&&pending.candidates.includes(input.index),'ILLEGAL_REPLACEMENT');
    this.run(()=>this.session.continueSwitch(side,input.index),true);
  }
  run(execute,continuing=false) {
    try {
      const result=execute(),views=Object.fromEntries(['player','enemy'].map(s=>[s,this.adapter.projectResult(this.session,result,s)]));
      if(continuing) {
        for(const s of ['player','enemy'])this.held[s].push(...views[s].events);
        // A partially selected simultaneous replacement has no public events yet.
        // Hazard KOs after actual entry are public progress: publish/play them before another choice.
        if(result.pendingSwitch&&!views.player.events.length&&!views.enemy.events.length){this.revision++;this.notify();return;}
        for(const s of ['player','enemy']){views[s].events=this.held[s];this.held[s]=[];}
      }
      this.revision++;this.phase='playback';this.acks.clear();
      for(const side of ['player','enemy'])this.visible[side]=structuredClone(views[side].state);
      for(const s of ['player','enemy'])this.emit(s,this.packet('battle_update',{...views[s],...(result.winner?{result:this.outcome(s)}:{})}));
    } catch {this.abort('SERVER_ERROR');}
  }
  finish() {
    this.phase='finished';this.selected.clear();
    for(const side of ['player','enemy'])this.visible[side]=this.adapter.initialView(this.session,side);
    this.onFinish();
    for(const side of ['player','enemy'])this.emit(side,this.packet('battle_finished',{result:this.outcome(side),state:this.adapter.initialView(this.session,side)}));
  }
  abort(reason='disconnect') {
    if(['finished','aborted'].includes(this.phase))return;
    if(this.session.battle.winner){this.finish();return;}
    this.phase='aborted';this.selected.clear();this.held={player:[],enemy:[]};
    for(const side of ['player','enemy'])this.emit(side,this.packet('battle_stopped',{reason}));
    this.acks.clear();this.onAbort(reason);
  }
}
