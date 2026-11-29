// Read-only presentation and network input; no combat engine is loaded here.
const TIMING=Object.freeze({moveName:500,damage:1000,stage:1000,status:1000,passive:1000,switch:1000,energy:750,message:1500,lunge:350}); // Same holds as the reused GO playback; presentation only.
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const attributes = (ids, elements) => ids.map(id=>`<span class="go-attribute-icon go-attribute-${esc(id)}" role="img" aria-label="${esc(elements.get(id))}属性"><span class="go-attribute-label">${esc(elements.get(id))}</span></span>`).join(' ');
export async function renderInitialBattle(packet,elements) {
  const response=await fetch('./index.html',{cache:'no-store'});if(!response.ok)throw Error('戦闘画面を読み込めません。');
  const doc=new DOMParser().parseFromString(await response.text(),'text/html');
  const view=doc.querySelector('#legacy-screens').content.querySelector('#battleView').cloneNode(true);
  view.querySelector('.battle-card').insertAdjacentHTML('afterbegin','<header class="go-mobile-battle-header"><strong>GENE ORDER</strong><span id="online-turn">1ターン</span></header>');
  view.classList.remove('is-hidden');view.id='online-battle-view';view.setAttribute('aria-label','通信対戦');
  view.querySelectorAll('#battleTutorialOverlay,#glossaryPanel,#exchangePanel,#switchGrid,#enemyInfoPanel,#dexButton').forEach(n=>n.remove());
  const dodge=document.createElement('button');dodge.className='tab-button';dodge.id='online-dodge';dodge.textContent='回避';view.querySelector('.command-tabs').prepend(dodge);
  view.querySelector('#glossaryButton').textContent='相性';view.querySelectorAll('button').forEach(b=>b.disabled=true);
  view.querySelector('#battleLog').classList.add('is-visible');
  const footer=document.createElement('div');footer.className='go-battle-footer';footer.innerHTML='<p id="online-reconnect-status" role="status" hidden></p><label><input type="checkbox" id="online-fast"> 演出Skip</label><p id="online-battle-message" role="status">接続を確認しています…</p><button type="button" class="small-button" id="online-battle-leave">部屋を退出</button><details><summary>戦闘ログ</summary><ol id="online-battle-log"></ol></details><section id="online-result" hidden role="status"></section>';
  view.querySelector('.battle-card').append(footer);return view;
}

export function bindOnlineBattle(view,initial,elements,send,chart=[]) {
  const $=selector=>view.querySelector(selector);
  let state=initial.state,prompt=null,busy=false,stopped=false,disposed=false,revision=initial.revision,expanded=null,switching=false,sending=false,paused=!!initial.paused,playSequence=0;
  const label=()=>$('#online-battle-message');
  const details=document.createElement('dialog');details.id='online-details';details.className='online-details';view.append(details);
  $('#online-fast').onchange=()=>view.classList.toggle('go-fast',$('#online-fast').checked);
  function inspect(which){if(busy||disposed)return;const own=which==='player',f=own?state.self:state.opponent,labels={phy_atk:'物理攻撃',phy_def:'物理防御',sp_atk:'特殊攻撃',sp_def:'特殊防御',speed:'敏捷'};
    details.innerHTML='<h2>'+esc(f.name)+'</h2><p>'+attributes(f.elements,elements)+'</p><div class="online-detail-grades">'+Object.entries(f.grades).map(([stat,g])=>'<p>'+labels[stat]+' <strong style="color:'+esc(g.color)+'">'+esc(g.letter)+'</strong>'+(own?' <span data-own-value>'+f.stats[stat]+'</span>':'')+'</p>').join('')+'</div><p>'+f.statuses.map(status=>'<span class="effect-chip effect-'+(['poison','burn','paralysis'].includes(status.id)?status.id:'other')+'">'+esc(status.name)+'（'+status.turns+'）</span>').join(' ')+'</p>'+(own?'<p>回復力 '+f.stats.regen_value+' ／ 回避率 '+f.evasionPercent+'% ／ EN回復 '+f.energyCharge+'</p><p>パッシブ：'+esc(f.passive)+'</p>':'')+'<button type="button" class="small-button" data-online-detail-close>戻る</button>';details.showModal();
  }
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
    return '<button type="button" class="move-button move-element-'+esc(m.elements[0])+'" '+(detail?'data-online-use':'data-online-open')+'="'+esc(m.id)+'" '+(m.available?'':'disabled')+'><span class="move-name">'+esc(m.name)+'</span><span class="move-cost">EN '+m.cost+'</span><span class="move-element">'+attributes(m.elements,elements)+'</span><span class="move-kind" data-go-kind="'+esc(kind)+'">'+({status:'変化',physical:'物理',special:'特殊'}[kind]||'')+'</span><span class="move-power power-chip">威力 '+(m.power||'―')+'</span>'+(detail&&m.affinity!=null?'<span class="go-move-affinity"><span class="go-move-matchup">×'+m.affinity+'</span></span>':'')+(detail?'<span class="move-text">'+esc(m.text||'')+'</span>':'')+'</button>';
  }
  function controls() {
    $('#battleLog').classList.toggle('is-visible',busy);
    const grid=$('#moveGrid'),available=!busy&&!sending&&!stopped&&!paused&&prompt;
    $('#glossaryButton').disabled=busy||disposed;
    $('#online-dodge').disabled=true;$('#switchTab').disabled=true;
    if(!available){grid.innerHTML='<p class="command-note">'+(stopped?'この対戦は終了しました。':paused?'再接続を待っています…':busy?'戦闘演出中…':'相手の入力・確認を待っています…')+'</p>';return;}
    if(prompt.phase==='replacement') {
      grid.innerHTML=prompt.replacement?'<p class="command-note">交代先を選択してください</p>'+prompt.replacement.candidates.map(c=>'<button class="small-button" type="button" data-online-replace="'+c.index+'">'+esc(c.name)+'　HP '+c.hp+'/'+c.maxHp+'</button>').join(''):'<p class="command-note">相手の補充・交代選択を待っています…</p>';return;
    }
    if(prompt.phase!=='choice'||prompt.selected.self){grid.innerHTML='<p class="command-note">行動確定済み。相手を待っています…</p>';return;}
    const c=prompt.controls;
    $('#online-dodge').disabled=!c.actions.some(a=>a.type==='move'&&a.moveId==='skill_000');$('#switchTab').disabled=!c.actions.some(a=>a.type==='switch');
    if(c.actions.some(a=>a.type==='skip')){grid.innerHTML='<button class="move-button" data-online-skip type="button">行動不可（ターンを進める）</button>';return;}
    if(switching){grid.innerHTML=c.actions.filter(a=>a.type==='switch').map(a=>{const f=state.ownTeam.find(f=>f.index===a.index);return '<button class="small-button" data-online-switch="'+a.index+'" type="button">'+esc(f.name)+' HP '+f.hp+'/'+f.maxHp+'</button>';}).join('')+'<button class="small-button" data-online-back type="button">戻る</button>';return;}
    const expandedMove=c.moves.find(m=>m.id===expanded);
    grid.innerHTML=expandedMove?'<div class="go-expanded-move">'+card(expandedMove,true)+'<button class="small-button go-move-back" data-online-back type="button">戻る</button></div>':c.moves.filter(m=>m.id!=='skill_000').map(m=>'<div class="go-move-card">'+card(m)+'</div>').join('');
    label().textContent=prompt.selected.opponent?'相手は行動確定済みです。自分の行動を選択してください。':'自分の行動を選択してください。';
  }
  function request(type,extra={}) {
    if(!prompt||busy||sending||stopped||paused)return;
    sending=true;expanded=null;switching=false;controls();send({type,battle_id:initial.battle_id,turn:prompt.turn,revision:prompt.revision,...extra});
  }
  view.addEventListener('keydown',event=>{const target=event.target.closest('[data-online-inspect]');if(target&&['Enter',' '].includes(event.key)){event.preventDefault();inspect(target.dataset.onlineInspect);}});
  view.addEventListener('click',event=>{const target=event.target.closest('[data-online-inspect]');if(target){inspect(target.dataset.onlineInspect);return;}if(event.target.closest('[data-online-detail-close]')){details.close();return;}const b=event.target.closest('button');if(!b||b.disabled)return;
    if(b.id==='glossaryButton'){const ids=[...elements.keys()];details.innerHTML='<h2>基本属性相性</h2><div class="go-chart-scroll"><table class="go-chart-table"><thead><tr><th>攻撃↓ 防御→</th>'+ids.map(id=>'<th>'+attributes([id],elements)+'</th>').join('')+'</tr></thead><tbody>'+ids.map(attack=>'<tr><th>'+attributes([attack],elements)+'</th>'+ids.map(defense=>'<td>×'+chart.find(r=>r.attack===attack&&r.defense===defense)?.multiplier+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><button class="small-button" type="button" data-online-detail-close>戻る</button>';details.showModal();}
    else if(b.id==='online-dodge')request('action',{action:{type:'move',moveId:'skill_000'}});
    else if(b.id==='switchTab'){switching=!switching;expanded=null;controls();}
    else if(b.hasAttribute('data-online-back')){switching=false;expanded=null;controls();}
    else if(b.dataset.onlineOpen){expanded=b.dataset.onlineOpen;controls();}
    else if(b.dataset.onlineUse)request('action',{action:{type:'move',moveId:b.dataset.onlineUse}});
    else if(b.dataset.onlineSwitch!=null)request('action',{action:{type:'switch',index:Number(b.dataset.onlineSwitch)}});
    else if(b.dataset.onlineReplace!=null)request('replace',{index:Number(b.dataset.onlineReplace)});
    else if(b.hasAttribute('data-online-skip'))request('action',{action:{type:'skip'}});
  });
  async function wait(ms) {const start=performance.now();while(!disposed&&!stopped&&!paused&&!$('#online-fast').checked&&performance.now()-start<ms)await new Promise(r=>setTimeout(r,16));}
  async function animate(event) {
    const source=$('#'+(event.side==='self'?'player':'enemy')+'Sprite .sprite-image-wrap'),target=$('#'+(event.side==='self'?'enemy':'player')+'Sprite');
    source.classList.add('online-attacking');
    const layer=$('#battleAnimationLayer'),a=event.animation;
    if(a){const sprite=document.createElement('div');sprite.className='online-sheet';sprite.style.width=a.width+'px';sprite.style.height=a.height+'px';sprite.style.backgroundImage='url("'+a.path+'")';sprite.style.backgroundSize=(a.columns*a.width)+'px '+(a.rows*a.height)+'px';const r=target.getBoundingClientRect(),field=$('.battle-field').getBoundingClientRect();sprite.style.left=r.left-field.left+r.width/2+'px';sprite.style.top=r.top-field.top+r.height/2+'px';layer.append(sprite);for(let repeat=0;repeat<a.repeatCount;repeat++)for(const n of a.order){if(disposed||stopped||paused||$('#online-fast').checked)break;sprite.style.backgroundPosition=-(n%a.columns*a.width)+'px '+(-Math.floor(n/a.columns)*a.height)+'px';await wait(1000/a.fps);}sprite.remove();}
    else await wait(TIMING.lunge);
    source.classList.remove('online-attacking');
  }
  async function play(packet) {
    if(disposed||stopped||packet.revision<=revision)return;
    const sequence=++playSequence;revision=packet.revision;if(details.open)details.close();busy=true;sending=false;prompt=null;controls();
    for(const event of packet.events) {
      if(disposed||stopped||paused)return;
      if(event.text){$('#battleLog').textContent=event.text;const li=document.createElement('li');li.textContent=event.text;$('#online-battle-log').append(li);}
      if(['move','charge'].includes(event.type)){await wait(TIMING.moveName);if(event.type==='move')await animate(event);}
      if(disposed||stopped||paused||sequence!==playSequence)return;update(event.state);if(event.text)await wait(['move','residual','faint','recoil','reflected','revenge'].includes(event.type)?TIMING.damage:['stage','stage-inverted'].includes(event.type)?TIMING.stage:['switch','replacement'].includes(event.type)?TIMING.switch:['energy','effect-energy','en-drain'].includes(event.type)?TIMING.energy:['passive','form-changed','transformed'].includes(event.type)?TIMING.passive:event.type==='status-applied'?TIMING.status:TIMING.message);
    }
    if(disposed||stopped||paused||sequence!==playSequence)return;update(packet.state);busy=false;label().textContent='相手の演出完了を待っています…';controls();send({type:'battle_ack',battle_id:initial.battle_id,revision:packet.revision});
  }
  function finish(result) {stopped=true;busy=false;sending=false;controls();$('#online-result').hidden=false;$('#online-result').textContent={win:'あなたの勝利です！',lose:'あなたの敗北です。',draw:'引き分けです。'}[result]||'対戦は終了しました。';label().textContent=$('#online-result').textContent;$('#online-battle-leave').textContent='ルーム画面へ戻る（退出）';}
  prompt=initial.prompt||null;update(state);controls();
  if(initial.result)finish(initial.result);
  else if(!paused&&(initial.type!=='battle_restored'||initial.ackRequired))send({type:'battle_ack',battle_id:initial.battle_id,revision:initial.revision});
  if(paused)label().textContent='相手との接続が切れました。再接続を待っています。';
  return {
    handle(packet){if(packet.battle_id!==initial.battle_id)return;if(packet.type==='battle_update')void play(packet);else if(packet.type==='battle_prompt'){if(packet.revision<revision)return;revision=packet.revision;prompt=packet;sending=false;controls();}else if(packet.type==='battle_finished'){if(packet.state)update(packet.state);finish(packet.result);}else if(packet.type==='battle_stopped')this.stop(packet.reason);},
    pause(text='相手との接続が切れました。再接続を待っています。'){paused=true;playSequence++;busy=false;sending=false;if(details.open)details.close();controls();label().textContent=text;},
    error(text){sending=false;controls();label().textContent=text;},
    stop(){stopped=true;busy=false;sending=false;controls();label().textContent='相手が退出・切断したため、この対戦は停止しました。';},
    dispose(){disposed=true;stopped=true;if(details.open)details.close();},
  };
}
