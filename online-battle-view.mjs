import {onlineEnergyBadge,onlineInspectMarkup,onlineStatText} from './online-battle-markup.mjs';
// Read-only presentation and network input; no combat engine is loaded here.
const TEXT_TIMING=globalThis.geneOrderBattleTextTiming??{speedScale:2,characterIntervalMs:40,online:{moveNameMs:250,damageMs:500,stageMs:500,statusMs:500,passiveMs:500,switchMs:500,energyMs:375,messageMs:750,lungeMs:350}};
const TIMING=Object.freeze({moveName:TEXT_TIMING.online.moveNameMs*TEXT_TIMING.speedScale,damage:TEXT_TIMING.online.damageMs*TEXT_TIMING.speedScale,stage:TEXT_TIMING.online.stageMs*TEXT_TIMING.speedScale,status:TEXT_TIMING.online.statusMs*TEXT_TIMING.speedScale,passive:TEXT_TIMING.online.passiveMs*TEXT_TIMING.speedScale,switch:TEXT_TIMING.online.switchMs*TEXT_TIMING.speedScale,energy:TEXT_TIMING.online.energyMs*TEXT_TIMING.speedScale,message:TEXT_TIMING.online.messageMs*TEXT_TIMING.speedScale,lunge:TEXT_TIMING.online.lungeMs});
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const attributes = (ids, elements) => ids.map(id=>`<span class="go-attribute-icon go-attribute-${esc(id)}" role="img" aria-label="${esc(elements.get(id))}属性"><span class="go-attribute-label">${esc(elements.get(id))}</span></span>`).join(' ');
export async function renderInitialBattle(packet,elements) {
  const response=await fetch('./index.html',{cache:'no-store'});if(!response.ok)throw Error('戦闘画面を読み込めません。');
  const doc=new DOMParser().parseFromString(await response.text(),'text/html');
  const view=doc.querySelector('#legacy-screens').content.querySelector('#battleView').cloneNode(true);
  view.querySelector('.battle-card').insertAdjacentHTML('afterbegin','<header class="go-mobile-battle-header"><strong>GENE ORDER</strong><span id="online-turn">1ターン</span></header>');
  view.classList.remove('is-hidden');view.id='online-battle-view';view.setAttribute('aria-label','通信対戦');
  view.dataset.goTheme='sf';view.dataset.goAtmosphere='combat';view.dataset.goLayout='legacy';
  view.querySelectorAll('#battleTutorialOverlay,#glossaryPanel,#exchangePanel,#switchGrid,#dexButton').forEach(n=>n.remove());
  const dodge=document.createElement('button');dodge.className='tab-button';dodge.id='online-dodge';dodge.textContent='回避';view.querySelector('.command-tabs').prepend(dodge);
  view.querySelector('#glossaryButton').textContent='相性';view.querySelectorAll('button').forEach(b=>b.disabled=true);
  view.querySelector('#battleLog').classList.add('is-visible');
  const footer=document.createElement('div');footer.className='go-battle-footer';footer.innerHTML='<p id="online-reconnect-status" role="status" hidden></p><label><input type="checkbox" id="online-fast"> 演出Skip</label><label><input type="checkbox" id="online-bgm" checked> BGM</label><button type="button" class="small-button" id="online-battle-leave">部屋を退出</button><details><summary>戦闘ログ</summary><ol id="online-battle-log"></ol></details><section id="online-result" hidden role="status"></section>';
  view.querySelector('.battle-card').append(footer);
  const message=document.createElement('div');message.id='online-battle-message';message.className='command-note';message.setAttribute('role','status');message.textContent='接続を確認しています…';view.querySelector('#moveGrid').prepend(message);
  view.querySelector('#battleStatusPanel').classList.add('is-hidden');
  return view;
}

export function bindOnlineBattle(view,initial,elements,send,chart=[]) {
  const $=selector=>view.querySelector(selector);
  let state=initial.state,prompt=null,busy=false,stopped=false,disposed=false,revision=initial.revision,expanded=null,switching=false,inspectSide=null,dodgeDetail=false,switchPreview=null,sending=false,paused=!!initial.paused,playSequence=0;
  const message=$('#online-battle-message'),label=()=>message;
  const details=document.createElement('dialog');details.id='online-details';details.className='detail-panel go-chart-panel';details.dataset.goTheme='sf';details.dataset.goAtmosphere='research';details.dataset.goLayout='legacy';view.append(details);
  $('#online-fast').onchange=()=>view.classList.toggle('go-fast',$('#online-fast').checked);
  function inspect(which){if(busy||disposed)return;dodgeDetail=false;switchPreview=null;inspectSide=which;expanded=null;switching=false;controls();}
  function update(next) {
    state=next;$('#online-turn').textContent=state.turn+'ターン';
    for(const [side,f,own]of [['player',state.self,true],['enemy',state.opponent,false]]) {
      const hud=$('#'+side+'Hud');
      if(!hud.querySelector('.hp-fill'))hud.innerHTML='<div class="hud-row"><div class="hud-name"></div></div><div class="hp-line"><span>体力</span><div class="meter"><div class="meter-fill hp-fill"></div></div>'+(own?'<span class="hud-value hp-value"></span>':'')+'</div><div class="energy-line"><span>EN</span><div class="meter energy-meter">'+f.energySegments.map(()=>'<span class="energy-segment"></span>').join('')+'</div></div>';
      hud.querySelector('.hud-name').innerHTML=attributes(f.elements,elements)+' '+esc(f.name);
      hud.querySelector('.hp-fill').style.width=Math.max(0,Math.min(100,f.hpPercent))+'%';hud.querySelector('.hp-fill').classList.toggle('is-low',f.hpPercent<=28);
      if(own)hud.querySelector('.hp-value').textContent=f.hp+'/'+f.maxHp;
      hud.querySelectorAll('.energy-segment').forEach((n,i)=>n.classList.toggle('is-filled',f.energySegments[i]));
      const sprite=$('#'+side+'Sprite');
      if(!sprite.querySelector('img'))sprite.innerHTML='<div class="sprite-image-wrap"><img class="sprite-image '+(own?'':'is-enemy')+'"><span class="online-sprite-notes"></span></div>';
      sprite.dataset.onlineInspect=side;sprite.setAttribute('role','button');sprite.tabIndex=0;
      const img=sprite.querySelector('img');if(img.getAttribute('src')!==f.imageSrc){img.src=f.imageSrc;img.onload=()=>img.style.setProperty('--go-source-width',img.naturalWidth+'px');}img.alt=f.name;
      sprite.classList.toggle('go-fainted',f.fainted);sprite.querySelector('.online-sprite-notes').textContent=[f.decoy?'デコイ':'',f.charging?'溜め中':''].filter(Boolean).join('／');
    }
    const fields=[...state.fields.self.map(f=>'自：'+f.name+'（'+f.turns+'）'),...state.fields.opponent.map(f=>'相：'+f.name+'（'+f.turns+'）')];$('#battleStatusPanel').textContent=fields.join('／')||'フィールド効果なし';
  }
  function card(m,detail=false) {
    const kind=m.category==='status'?'status':m.attack_type;
    return '<button type="button" class="move-button move-element-'+esc(m.elements[0])+(!m.available?' go-move-unavailable':'')+'" '+(detail?'data-online-use':'data-online-open')+'="'+esc(m.id)+'" '+(detail&&!m.available?'disabled':'')+'><span class="move-name">'+esc(m.name)+'</span><span class="move-cost">'+onlineEnergyBadge(m.cost)+'</span><span class="move-element">'+attributes(m.elements,elements)+'</span><span class="move-kind" data-go-kind="'+esc(kind)+'">'+({status:'変化',physical:'物理',special:'特殊'}[kind]||'')+'</span><span class="move-power power-chip">威力 '+(m.category==='attack'?m.power:'—')+'</span>'+(detail&&m.affinity!=null?'<span class="go-move-affinity"><span class="go-move-matchup">×'+m.affinity+'</span></span>':'')+(detail?'<span class="move-text">'+esc(onlineStatText(m.text))+'</span>'+(!m.available?'<span class="go-move-issue">'+esc(onlineStatText(m.reason))+'</span>':''):'')+'</button>';
  }
  function controls() {
    $('#battleLog').classList.toggle('is-visible',busy);
    const grid=$('#moveGrid'),panel=$('#enemyInfoPanel'),available=!busy&&!sending&&!stopped&&!paused&&prompt;
    grid.classList.toggle('switch-grid',!!(switching||prompt?.phase==='replacement'));
    function draw(html){grid.innerHTML=html;grid.prepend(message);}
    const inspecting=(inspectSide||switchPreview)&&!busy&&!disposed;
    panel.classList.toggle('is-hidden',!inspecting);grid.classList.toggle('is-hidden',!!inspecting);
    $('#glossaryButton').disabled=busy||disposed;
    $('#online-dodge').disabled=true;$('#switchTab').disabled=true;
    if(inspecting){const own=!!switchPreview||inspectSide==='player',f=switchPreview?state.ownTeam.find(f=>f.index===switchPreview.index):own?state.self:state.opponent;panel.innerHTML=onlineInspectMarkup(f,own,attributes(f.elements,elements),switchPreview?[]:own?state.fields.self:state.fields.opponent);if(switchPreview)panel.innerHTML=panel.innerHTML.replace('data-online-inspect-back','data-online-switch-back')+'<button type="button" class="primary-button" data-online-confirm-switch>交代</button>';return;}
    if(!available){draw('');label().textContent=stopped?'この対戦は終了しました。':paused?'再接続を待っています…':busy?'戦闘演出中…':'相手の入力・確認を待っています…';return;}
    if(prompt.phase==='replacement') {
      draw(prompt.replacement?prompt.replacement.candidates.map(c=>'<button class="switch-button" type="button" data-online-replace="'+c.index+'"><span class="switch-name">'+esc(c.name)+'</span><span class="switch-meta">体力 '+c.hp+'/'+c.maxHp+'</span></button>').join(''):'');
      label().textContent=prompt.replacement?'交代先を選択してください。':'相手の補充・交代選択を待っています…';return;
    }
    if(prompt.phase!=='choice'||prompt.selected.self){draw('');label().textContent='行動確定済み。相手を待っています…';return;}
    const c=prompt.controls;
    $('#online-dodge').disabled=!c.actions.some(a=>a.type==='move'&&a.moveId==='skill_000');$('#switchTab').disabled=!c.actions.some(a=>a.type==='switch');
    if(c.actions.some(a=>a.type==='skip')){draw('<button class="move-button" data-online-skip type="button">行動不可（ターンを進める）</button>');label().textContent='使用可能な技と交代先がありません。';return;}
    if(switching){draw(c.actions.filter(a=>a.type==='switch').map(a=>{const f=state.ownTeam.find(f=>f.index===a.index);return '<button class="switch-button" data-online-switch="'+a.index+'" type="button"><span class="switch-name">'+esc(f.name)+'</span><span class="switch-meta">体力 '+f.hp+'/'+f.maxHp+' / '+onlineEnergyBadge(f.energy)+'</span></button>';}).join('')+'<button class="small-button" data-online-back type="button">戻る</button>');label().textContent='自分の交代先を選択してください。';return;}
    if(dodgeDetail){draw('<div class="go-expanded-move"><button class="move-button" type="button" data-online-confirm-dodge><span class="move-name">回避</span><span class="move-text">回避率 '+state.self.evasionPercent+'%</span></button><button class="small-button go-move-back" type="button" data-online-back>戻る</button></div>');label().textContent='回避を確認';return;}
    const expandedMove=c.moves.find(m=>m.id===expanded);
    draw(expandedMove?'<div class="go-expanded-move">'+card(expandedMove,true)+'<button class="small-button go-move-back" data-online-back type="button">戻る</button></div>':c.moves.filter(m=>m.id!=='skill_000').map(m=>'<div class="go-move-card">'+card(m)+'</div>').join(''));
    label().textContent=expandedMove?'自分の技を確認':prompt.selected.opponent?'相手は行動確定済みです。自分の行動を選択してください。':'自分の行動を選択';
  }
  function request(type,extra={}) {
    if(!prompt||busy||sending||stopped||paused)return;
    sending=true;expanded=null;switching=false;inspectSide=null;dodgeDetail=false;switchPreview=null;controls();send({type,battle_id:initial.battle_id,turn:prompt.turn,revision:prompt.revision,...extra});
  }
  view.addEventListener('keydown',event=>{const target=event.target.closest('[data-online-inspect]');if(target&&['Enter',' '].includes(event.key)){event.preventDefault();inspect(target.dataset.onlineInspect);}});
  view.addEventListener('click',event=>{const target=event.target.closest('[data-online-inspect]');if(target){inspect(target.dataset.onlineInspect);return;}if(event.target.closest('[data-online-inspect-back]')){inspectSide=null;controls();return;}if(event.target.closest('[data-online-detail-close]')){details.close();return;}const b=event.target.closest('button');if(!b||b.disabled)return;
    if(b.id==='glossaryButton'){const ids=[...elements.keys()];details.innerHTML='<h2>基本属性相性</h2><div class="go-chart-scroll"><table class="go-chart-table"><thead><tr><th>攻撃↓ 防御→</th>'+ids.map(id=>'<th>'+attributes([id],elements)+'</th>').join('')+'</tr></thead><tbody>'+ids.map(attack=>'<tr><th>'+attributes([attack],elements)+'</th>'+ids.map(defense=>'<td>×'+chart.find(r=>r.attack===attack&&r.defense===defense)?.multiplier+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><button class="small-button" type="button" data-online-detail-close>戻る</button>';details.showModal();}
    else if(b.id==='online-dodge'){if(dodgeDetail)request('action',{action:{type:'move',moveId:'skill_000'}});else{dodgeDetail=true;inspectSide=null;switching=false;controls();}}
    else if(b.hasAttribute('data-online-confirm-dodge'))request('action',{action:{type:'move',moveId:'skill_000'}});
    else if(b.hasAttribute('data-online-switch-back')){switchPreview=null;controls();}
    else if(b.hasAttribute('data-online-confirm-switch')){const choice=switchPreview;if(choice)request(choice.replacement?'replace':'action',choice.replacement?{index:choice.index}:{action:{type:'switch',index:choice.index}});}
    else if(b.id==='switchTab'){inspectSide=null;dodgeDetail=false;switching=!switching;expanded=null;controls();}
    else if(b.hasAttribute('data-online-back')){switching=false;dodgeDetail=false;expanded=null;controls();}
    else if(b.dataset.onlineOpen){dodgeDetail=false;expanded=b.dataset.onlineOpen;controls();}
    else if(b.dataset.onlineUse)request('action',{action:{type:'move',moveId:b.dataset.onlineUse}});
    else if(b.dataset.onlineSwitch!=null){switchPreview={index:Number(b.dataset.onlineSwitch),replacement:false};controls();}
    else if(b.dataset.onlineReplace!=null){switchPreview={index:Number(b.dataset.onlineReplace),replacement:true};controls();}
    else if(b.hasAttribute('data-online-skip'))request('action',{action:{type:'skip'}});
  });
  async function wait(ms) {const start=performance.now();while(!disposed&&!stopped&&!paused&&!$('#online-fast').checked&&performance.now()-start<ms)await new Promise(r=>setTimeout(r,16));}
  async function animate(event) {
    const source=$('#'+(event.side==='self'?'player':'enemy')+'Sprite .sprite-image-wrap');
    const target=['self','opponent'].includes(event.animationTarget)?$('#'+(event.animationTarget==='self'?'player':'enemy')+'Sprite'):null;
    if(target&&event.animationTarget!==event.side)source.classList.add('online-attacking');
    const layer=$('#battleAnimationLayer'),a=event.animation;
    if(a&&target){const sprite=document.createElement('div');sprite.className='online-sheet';sprite.style.width=a.width+'px';sprite.style.height=a.height+'px';sprite.style.backgroundImage='url("'+a.path+'")';sprite.style.backgroundSize=(a.columns*a.width)+'px '+(a.rows*a.height)+'px';const r=(target.querySelector('.sprite-image')??target).getBoundingClientRect(),field=layer.getBoundingClientRect();sprite.style.left=r.left-field.left+r.width/2+'px';sprite.style.top=r.top-field.top+r.height/2+'px';layer.append(sprite);for(let repeat=0;repeat<a.repeatCount;repeat++)for(const n of a.order){if(disposed||stopped||paused||$('#online-fast').checked)break;sprite.style.backgroundPosition=-(n%a.columns*a.width)+'px '+(-Math.floor(n/a.columns)*a.height)+'px';await wait(1000/a.fps);}sprite.remove();}
    else await wait(TIMING.lunge);
    source.classList.remove('online-attacking');
  }
  async function play(packet) {
    if(disposed||stopped||packet.revision<=revision)return;
    const sequence=++playSequence;revision=packet.revision;inspectSide=null;dodgeDetail=false;switchPreview=null;if(details.open)details.close();busy=true;sending=false;prompt=null;controls();
    for(const event of packet.events) {
      if(disposed||stopped||paused)return;
      let messageLine=null,historyLine=null;
      if(event.text){messageLine=$('#battleLog');historyLine=document.createElement('li');$('#online-battle-log').append(historyLine);await typeText(event.text,[messageLine,historyLine],sequence);}
      if(['move','charge'].includes(event.type)){await wait(TIMING.moveName);if(event.type==='move')await animate(event);}
      if(disposed||stopped||paused||sequence!==playSequence)return;update(event.state);if(event.text)await wait(['move','residual','faint','recoil','reflected','revenge'].includes(event.type)?TIMING.damage:['stage','stage-inverted'].includes(event.type)?TIMING.stage:['switch','replacement'].includes(event.type)?TIMING.switch:['energy','effect-energy','en-drain'].includes(event.type)?TIMING.energy:['passive','form-changed','transformed'].includes(event.type)?TIMING.passive:event.type==='status-applied'?TIMING.status:TIMING.message);
    }
    if(disposed||stopped||paused||sequence!==playSequence)return;update(packet.state);busy=false;label().textContent='相手の演出完了を待っています…';controls();send({type:'battle_ack',battle_id:initial.battle_id,revision:packet.revision});
  }
  async function typeText(text,nodes,sequence) {
    const characters=Array.from(String(text));
    for(let i=0;i<characters.length;i++){
      if(disposed||stopped||sequence!==playSequence)return;
      if(paused){for(const node of nodes)node.textContent=String(text);return;}
      for(const node of nodes)node.textContent=characters.slice(0,i+1).join('');
      if(i+1<characters.length)await wait(TEXT_TIMING.characterIntervalMs);
    }
  }
  function finish(result) {dodgeDetail=false;switchPreview=null;inspectSide=null;stopped=true;busy=false;sending=false;controls();$('#online-result').hidden=false;$('#online-result').textContent={win:'あなたの勝利です！',lose:'あなたの敗北です。',draw:'引き分けです。'}[result]||'対戦は終了しました。';label().textContent=$('#online-result').textContent;$('#online-battle-leave').textContent='ルーム画面へ戻る（退出）';}
  prompt=initial.prompt||null;update(state);controls();
  if(initial.result)finish(initial.result);
  else if(!paused&&(initial.type!=='battle_restored'||initial.ackRequired))send({type:'battle_ack',battle_id:initial.battle_id,revision:initial.revision});
  if(paused)label().textContent='相手との接続が切れました。再接続を待っています。';
  return {
    handle(packet){if(packet.battle_id!==initial.battle_id)return;if(packet.type==='battle_update')void play(packet);else if(packet.type==='battle_prompt'){if(packet.revision<revision)return;revision=packet.revision;prompt=packet;sending=false;controls();}else if(packet.type==='battle_finished'){if(packet.state)update(packet.state);finish(packet.result);}else if(packet.type==='battle_stopped')this.stop(packet.reason);},
    pause(text='相手との接続が切れました。再接続を待っています。'){inspectSide=null;dodgeDetail=false;switchPreview=null;paused=true;playSequence++;busy=false;sending=false;if(details.open)details.close();controls();label().textContent=text;},
    error(text){sending=false;controls();label().textContent=text;},
    stop(){dodgeDetail=false;switchPreview=null;inspectSide=null;stopped=true;busy=false;sending=false;controls();label().textContent='相手が退出・切断したため、この対戦は停止しました。';},
    dispose(){disposed=true;stopped=true;if(details.open)details.close();},
  };
}
