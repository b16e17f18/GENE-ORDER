import {rentalSetupModel,rentalSetupMarkup,rentalInspectMarkup} from './online-rental.mjs?fix=20261218';
import {connectionTarget} from './online-config.mjs';
import {openOnlineSocket,CONNECTION_TIMING} from './online-connect.mjs';
import {createOnlineBattleMusic} from './online-bgm.mjs';
import {loadLocalDataVersion} from './online-data.mjs?csv-set=17';
import {attributes,renderInitialBattle,bindOnlineBattle} from './online-battle-view.mjs?phase=5a&fix=20261218';
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const battleMusic = createOnlineBattleMusic();
  const errors = {INVALID_FORMAT:'対戦形式が正しくありません。',INVALID_RENTAL:'そのチームはこの形式で使用できません。',INVALID_SELECTION:'所属個体から重複なく3体を選出してください。',SELECTION_LOCKED:'確定済みの選出・チームは変更できません。',STALE_SETUP:'準備画面を更新しました。もう一度操作してください。',LOBBY_PAUSED:'相手の再接続を待っています。', INVALID_MESSAGE:'入力が正しくありません。', INVALID_CODE:'合言葉は英数字4文字です。', ROOM_NOT_FOUND:'その合言葉の部屋はありません。', ROOM_FULL:'部屋は満員です。', ALREADY_IN_ROOM:'先に現在の部屋を退出してください。', NOT_IN_ROOM:'部屋に参加していません。', SERVER_FULL:'サーバーが混み合っています。', RATE_LIMIT:'操作が多すぎます。少し待って再接続してください。', DUPLICATE_REQUEST:'同じ操作を重複して送信できません。', INVALID_TEAM:'3体と先発を正しく指定してください。', DATA_MISMATCH:'CSVのバージョンが一致しません。ページとサーバーのデータを確認してください。', BATTLE_STARTED:'戦闘開始後は編成・準備状態を変更できません。', ROOM_CLOSED:'この部屋は戦闘開始済みです。', BATTLE_INIT_FAILED:'戦闘初期化に失敗しました。', ILLEGAL_ACTION:'その行動は現在選択できません。', WRONG_TURN:'ターンが一致しません。', STALE_REVISION:'古い入力は受け付けられません。', ACTION_LOCKED:'このターンの行動は確定済みです。', WRONG_PHASE:'現在は入力を受け付けていません。', BATTLE_FINISHED:'この戦闘は終了しています。', ILLEGAL_REPLACEMENT:'その交代先は選択できません。', WRONG_BATTLE:'対戦IDが一致しません。', NOT_IN_BATTLE:'対戦を開始していません。', DUPLICATE_ACK:'演出完了は通知済みです。',SERVER_ERROR:'通信サーバーでエラーが発生したため対戦を停止しました。',BATTLE_PAUSED:'接続の復帰を待っています。',INVALID_TOKEN:'再接続の本人確認に失敗しました。',RECONNECT_EXPIRED:'再接続の猶予時間が終了しました。' };
  let socket = null, connecting = null, connectionAbort = null, inRoom = false, sequence = 0, pending = false, responseTimer;
  let catalog=null,roomState=null,team=[],lead=null,localVersion=null,battleId=null,battleUI=null;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const elements=new Map();
  let displayedTeamId=null,browsingTeams=false,queuedTeamLock=null,rentalScreen=null,leaveToTitle=false;
  const storageKey='go-online-resume-v1';
  let resumeInfo=null,retryTimer=null,reconnectDeadline=null,mountGeneration=0,battleQueue=[],networkPaused=false,expiryTimer=null;
  try{resumeInfo=JSON.parse(sessionStorage.getItem(storageKey)||'null');}catch{}
  function saveResume(){try{if(resumeInfo)sessionStorage.setItem(storageKey,JSON.stringify(resumeInfo));else sessionStorage.removeItem(storageKey);}catch{}}
  function clearResume(){resumeInfo=null;saveResume();clearTimeout(retryTimer);retryTimer=null;reconnectDeadline=null;clearTimeout(expiryTimer);expiryTimer=null;}
  function expireResume(){
    const previous=socket;connectionAbort?.abort();socket=null;connecting=null;clearResume();previous?.close();resetRoom();finish();
    $('online-connection').textContent='再接続の猶予時間が終了しました。';
  }
  function retryResume(){
    if(!resumeInfo?.active||retryTimer)return;
    reconnectDeadline ||= resumeInfo.expiresAt||Date.now()+resumeInfo.reconnectGraceMs;
    resumeInfo.expiresAt=reconnectDeadline;saveResume();
    if(!expiryTimer)expiryTimer=setTimeout(expireResume,Math.max(0,reconnectDeadline-Date.now()));
    if(Date.now()>=reconnectDeadline){expireResume();return;}
    battleUI?.pause('再接続しています…');$('online-connection').textContent='再接続しています…';
    retryTimer=setTimeout(async()=>{retryTimer=null;if(!resumeInfo?.active)return;try{const ws=await connect();ws.send(JSON.stringify({type:'resume',requestId:'r'+(++sequence),roomId:resumeInfo.roomId,token:resumeInfo.token}));}catch{retryResume();}},500);
  }
  async function mountBattle(data){
    if(!inRoom)return;const generation=++mountGeneration,fast=document.querySelector('#online-fast')?.checked||false;
    battleUI?.dispose();battleUI=null;battleQueue=[];battleId=data.battle_id;
    const view=await renderInitialBattle(data,elements);
    if(generation!==mountGeneration||!inRoom)return;
    $('online-battle').replaceChildren(view);$('online-lobby').hidden=true;$('online-battle').hidden=false;
    battleUI=bindOnlineBattle(view,{...data,paused:!!data.paused||networkPaused||!socket},elements,payload=>{if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({...payload,requestId:'r'+(++sequence)}));},catalog.effectiveness);
    const bgmToggle=view.querySelector('#online-bgm');bgmToggle.checked=battleMusic.enabled;bgmToggle.onchange=()=>battleMusic.setEnabled(bgmToggle.checked);
    view.addEventListener('pointerdown',()=>battleMusic.retry());
    view.addEventListener('keydown',()=>battleMusic.retry());
    battleMusic.start(data.battle_id);
    view.querySelector('#online-fast').checked=fast;view.querySelector('#online-fast').dispatchEvent(new Event('change'));
    for(const packet of battleQueue)battleUI.handle(packet);battleQueue=[];
    $('online-battle-leave').onclick=()=>command('leave');
    if(resumeInfo){resumeInfo.active=true;resumeInfo.expiresAt=null;saveResume();}
    if(!socket||roomState?.phase==='ended')battleUI.pause('再接続しています…');
    if(data.type==='battle_restored'){$('online-connection').textContent='再接続しました';const status=view.querySelector('#online-reconnect-status');status.hidden=false;status.textContent=data.paused?'相手との接続が切れました。再接続を待っています。':'再接続しました';notice('再接続しました。');}
    finish();
  }
  function renderSetup() {
    if(!catalog||!inRoom)return;
    if(roomState?.format&&roomState.format!=='legacy'&&catalog){
      const html=rentalSetupMarkup(roomState,catalog,elements,{teamId:displayedTeamId,browsing:browsingTeams});
      const previousScreen=rentalScreen;rentalScreen=html.screen;displayedTeamId=html.displayedTeam;
      $('online-setup').dataset.step=html.screen;
      $('online-step-title').textContent=({team:'レンタルチーム選択',selection:'3体の選出',lead:'先発GENE選択',waiting:'相手の確定待ち',ready:'準備完了'})[html.screen];
      $('online-rentals').hidden=false;
      for(const [id,key] of [['online-rental-list','rentals'],['online-roster','roster'],['online-selected','selected'],['online-opponent-preview','preview']])$(id).innerHTML=html[key];
      $('online-rental-stage').textContent=html.stage;
      $('online-selection-count').textContent='選出 '+team.length+' / 3';
      $('online-format-label').textContent=roomState.format.toUpperCase()+' ／ 3対3';
      $('online-format').value=roomState.format;controls();if(previousScreen!==html.screen){$('online-step-title').focus({preventScroll:true});window.scrollTo({top:0,behavior:'auto'});}return;
    }
    $('online-rentals').hidden=true;
    rentalScreen=null;
    $('online-step-title').textContent='対戦準備';
    for(const id of ['online-selected','online-roster','online-ready','online-ready-status'])$(id).hidden=false;
    for(const id of ['online-team-back','online-selection-confirm','online-rental-lock','online-selection-count'])$(id).hidden=true;
    $('online-selected').innerHTML=team.map(id=>{const c=catalog.roster.find(c=>c.character_id===id);return '<div class="selected-slot is-filled"><div class="slot-name">'+esc(c.name)+(id===lead?'（先発）':'')+'</div><div class="setup-actions"><button class="small-button" type="button" data-online-lead="'+id+'" '+(id===lead?'disabled':'')+'>先発にする</button><button class="small-button" type="button" data-online-remove="'+id+'">外す</button></div></div>';}).join('')||'<div class="selected-slot">未編成</div>';
    $('online-roster').innerHTML=catalog.roster.map(c=>{const selected=team.includes(c.character_id);return '<article class="character-card '+(selected?'is-selected':'')+'"><button type="button" class="card-select-button" data-online-pick="'+c.character_id+'" '+(!selected&&team.length>=catalog.teamSize?'disabled':'')+'><div class="card-topline"><span class="card-name">'+esc(c.name)+'</span><span class="go-card-attributes">'+attributes(c.elements,elements)+'</span></div><div class="card-image-frame"><img src="'+esc(c.imageSrc)+'" alt=""></div><div class="card-slot-meta">スロット '+c.slot+'</div></button></article>';}).join('');
    controls();
  }
  loadLocalDataVersion().then(version=>{localVersion=version;controls();}).catch(error=>{$('online-data-status').textContent=error.message;$('online-data-status').hidden=false;});
  const automatic=connectionTarget(location);
  $('online-format').value='vs6';
  $('online-endpoint').value=automatic.url;
  $('online-connection').textContent=automatic.message;
  function controls() {
    const configured=!!connectionTarget(location,$('online-endpoint').value).url;
    $('online-entry').hidden=inRoom;
    $('online-intro').hidden=inRoom;$('online-endpoint-settings').hidden=inRoom;$('online-lobby').dataset.inRoom=String(inRoom);
    document.querySelectorAll('[data-online-format]').forEach(b=>{b.disabled=inRoom||pending;b.setAttribute('aria-pressed',String(b.dataset.onlineFormat===$('online-format').value));});
    $('online-format').disabled=inRoom||pending;
    $('online-create').disabled = inRoom || pending || !configured;
    $('online-join').disabled = inRoom || pending || !configured;
    $('online-copy-code').disabled=!inRoom;
    $('online-join-code').disabled = inRoom || pending;
    $('online-endpoint').disabled = inRoom || pending;
    $('online-leave').disabled = !inRoom || pending;
    $('online-room').hidden = !inRoom;
    $('online-setup').hidden = !inRoom || !catalog || roomState?.phase!=='preparing';
    const ready=!!roomState?.ready?.[roomState?.you],matching=localVersion&&localVersion===catalog?.dataVersion;
    $('online-ready').textContent=ready?'準備完了を取り消す':'準備完了';
    $('online-ready').disabled=pending||!inRoom||roomState?.phase!=='preparing'||!matching||(!ready&&team.length!==catalog?.teamSize);
    $('online-data-status').hidden=!localVersion||!catalog||!!matching;
    if(localVersion)$('online-data-status').textContent=!catalog?'正式CSVを読み込みました。入室してください。':matching?'正式CSVの一致を確認しました。':'CSVのバージョンが一致しません。';
    if(roomState)$('online-ready-status').textContent='自分：'+(ready?'準備完了':'編成中')+' ／ 相手：'+(roomState.ready?.[roomState.you==='host'?'guest':'host']?'準備完了':'準備待ち');
    $('online-setup').querySelectorAll('[data-online-pick],[data-online-remove],[data-online-lead]').forEach(button=>{button.disabled=pending||!matching||roomState?.phase!=='preparing'||(button.dataset.onlinePick?!team.includes(button.dataset.onlinePick)&&team.length>=catalog?.teamSize:button.dataset.onlineLead===lead);});
    if(roomState?.format&&roomState.format!=='legacy'&&catalog){
      const m=rentalSetupModel(roomState,catalog),blocked=pending||networkPaused||!socket||!matching||roomState.phase!=='preparing'||Object.keys(roomState.reconnectDeadlines??{}).length>0;
      const display=catalog.rentalTeams.find(t=>t.id===displayedTeamId);
      $('online-rental-lock').hidden=rentalScreen!=='team';
      $('online-rental-lock').disabled=blocked||!display?.formats.includes(roomState.format);
      $('online-selection-confirm').hidden=rentalScreen!=='selection';
      $('online-selection-confirm').disabled=blocked||!m.canConfirm;
      $('online-ready').disabled=blocked||(!ready&&!m.canReady);
      $('online-ready').hidden=!['lead','ready'].includes(rentalScreen);
      $('online-team-back').hidden=roomState.format!=='vs3'||rentalScreen!=='selection'||m.own.selectionLocked;
      $('online-team-back').disabled=blocked;
      $('online-rental-list').hidden=rentalScreen!=='team';
      $('online-roster').hidden=rentalScreen!=='selection';
      $('online-selected').hidden=rentalScreen!=='lead';
      $('online-selection-count').hidden=rentalScreen!=='selection';
      $('online-ready-status').hidden=!['waiting','ready'].includes(rentalScreen);
      if(rentalScreen==='waiting')$('online-ready-status').textContent='自分：'+(roomState.format==='vs6'?'チーム':'選出')+'確定済み ／ 相手：選択中';
      $('online-setup').querySelectorAll('[data-rental-page]').forEach(b=>{const i=catalog.rentalTeams.findIndex(t=>t.id===displayedTeamId);b.disabled=blocked||i+Number(b.dataset.rentalPage)<0||i+Number(b.dataset.rentalPage)>=catalog.rentalTeams.length;});
      $('online-setup').querySelectorAll('[data-rental-team],[data-online-pick],[data-online-remove],[data-online-lead]').forEach(b=>{
        if(b.dataset.rentalTeam){const t=catalog.rentalTeams.find(t=>t.id===b.dataset.rentalTeam);b.disabled=blocked||m.own.teamLocked||!t?.formats.includes(roomState.format);}
        else if(b.dataset.onlineLead)b.disabled=blocked||!m.canLead||b.dataset.onlineLead===lead;
        else b.disabled=blocked||!m.canPick||!!b.dataset.onlinePick&&!team.includes(b.dataset.onlinePick)&&team.length>=3;
      });
    }
    const exit=$('online-battle-leave');if(exit)exit.disabled=pending||!inRoom;
  }
  function notice(text) {
    const li = document.createElement('li'); li.textContent = text; $('online-notices').append(li);
    while ($('online-notices').children.length > 12) $('online-notices').firstElementChild.remove();
  }
  function finish() { pending = false; clearTimeout(responseTimer); controls(); }
  function resetRoom() { battleMusic.leave();clearResume();mountGeneration++;  battleUI?.dispose();battleUI=null;inRoom = false;displayedTeamId=null;browsingTeams=false;queuedTeamLock=null;rentalScreen=null;roomState=null;team=[];lead=null;battleId=null;$('online-battle').replaceChildren();$('online-battle').hidden=true;$('online-lobby').hidden=false; $('online-code').textContent = ''; $('online-self').textContent = ''; $('online-peer').textContent = ''; }
  async function connect() {
    if (connecting) return connecting;
    const target=connectionTarget(location,$('online-endpoint').value);if(!target.url)throw Error(target.message);
    const url=new URL(target.url);
    if (socket?.readyState === WebSocket.OPEN && socket.url === url.href) return socket;
    if (socket) { const previous = socket; socket = null; previous.close(); }
    connectionAbort = new AbortController();
    connecting = (async () => {
      const ws = await openOnlineSocket(url.href,{reconnecting:!!resumeInfo?.active,signal:connectionAbort.signal,onStatus:text=>{$('online-connection').textContent=text;}});
      socket=ws;$('online-connection').textContent='接続済み';
      ws.onerror = () => { if(socket===ws)$('online-error').textContent='通信サーバーに接続できません。接続先と起動状態を確認してください。'; };
      ws.onclose = event => {
        if(socket!==ws)return;socket=null;
        if(event.reason==='Connection replaced'){clearResume();battleUI?.pause('別の接続で復帰したため、この接続を停止しました。');finish();return;}
        const wasInRoom=inRoom;
        if(resumeInfo?.active){networkPaused=true;pending=false;clearTimeout(responseTimer);retryResume();controls();return;}
        resetRoom();finish();$('online-connection').textContent='切断されました';if(wasInRoom)notice('接続が切れたため部屋から退出しました。');
      };
      ws.onmessage = event => {
        if (socket !== ws) return;
        let data; try { data = JSON.parse(event.data); } catch { return; }
        if (data.protocol !== 1) return;
        if(data.type==='catalog'){catalog=data;elements.clear();for(const e of catalog.elements)elements.set(e.id,e.name);renderSetup();}
        if(['battle_prompt','battle_update','battle_finished','battle_stopped'].includes(data.type)){if(battleUI)battleUI.handle(data);else battleQueue.push(data);finish();}
        if(data.type==='resume_token'){
          resumeInfo={token:data.token,roomId:data.roomId,reconnectGraceMs:data.reconnectGraceMs,endpoint:socket.url,active:!!data.lobby};saveResume();
        }
        if(data.type==='battle_connection'){networkPaused=data.paused;if(data.paused)battleUI?.pause('相手との接続が切れました。再接続を待っています。');}
        if(data.type==='battle_initial'||data.type==='battle_restored'){
          if(data.type==='battle_initial'&&battleId===data.battle_id)return;
          if(resumeInfo){resumeInfo.active=true;saveResume();}
          clearTimeout(retryTimer);retryTimer=null;reconnectDeadline=null;clearTimeout(expiryTimer);expiryTimer=null;networkPaused=!!data.paused;
          void mountBattle(data).catch(error=>{$('online-error').textContent=error.message;finish();});
        }
        if (data.type === 'error') { queuedTeamLock=null;leaveToTitle=false; if(['INVALID_TOKEN','RECONNECT_EXPIRED'].includes(data.code)){clearResume();resetRoom();} const text=errors[data.code] || data.code; $('online-error').textContent=text;battleUI?.error(text);finish(); }
        if(data.type==='room_expired'){const result={win:'勝利',lose:'敗北',draw:'引き分け'}[data.result];resetRoom();notice('終了済みルームの保存期間が終了しました。'+(result?'対戦結果：'+result+'。':''));finish();}
        if (data.type === 'left') { resetRoom(); notice('部屋を退出しました。'); finish();if(leaveToTitle)location.href='./index.html'; }
        if (data.type === 'room') {
          if (typeof data.code !== 'string' || !/^[A-HJ-NP-Z2-9]{4}$/.test(data.code) || !['host','guest'].includes(data.you) || typeof data.members?.host !== 'boolean' || typeof data.members?.guest !== 'boolean') return;
          const first = !inRoom; inRoom = true;roomState=data;if(data.event==='peer_reconnected'&&data.phase==='preparing'){clearTimeout(retryTimer);retryTimer=null;clearTimeout(expiryTimer);expiryTimer=null;reconnectDeadline=null;networkPaused=false;if(resumeInfo){resumeInfo.expiresAt=null;saveResume();}$('online-connection').textContent='再接続しました';}team=[...(data.ownTeam?.ids||[])];lead=data.ownTeam?.lead||null;
          $('online-code').textContent = data.code;
          $('online-self').textContent = '自分：参加中（' + (data.you === 'host' ? 'ホスト' : 'ゲスト') + '）';
          $('online-peer').textContent = data.members[data.you === 'host' ? 'guest' : 'host'] ? '相手：参加中' : '相手：入室待ち';
          if (first) notice(data.event === 'created' ? '部屋を作成しました。合言葉を相手に伝えてください。' : '部屋に参加しました。');
          else if (data.event === 'peer_joined') notice('相手が入室しました。');
          if(data.event==='peer_disconnected')notice('相手との接続が切れました。再接続を待っています。');
          if (data.event === 'peer_left') notice(data.reason === 'disconnect' ? '相手の接続が切れました。' : '相手が退出しました。');
          if(data.phase==='ended'){clearResume();battleUI?.stop();}
          if(data.phase==='ended'&&$('online-battle-message'))$('online-battle-message').textContent=data.reason==='reconnect_timeout'?'再接続の猶予時間が終了しました。':'相手が退出したため、この対戦は停止しました。';
          renderSetup();finish();
          if(queuedTeamLock&&data.ownRental?.teamId===queuedTeamLock.id&&data.ownRental.revision>queuedTeamLock.revision){queuedTeamLock=null;void command('rental_lock',setupMeta());}
        }
      };
      return ws;
    })();
    try { return await connecting; } finally { connecting = null; connectionAbort = null; }
  }
  async function command(type,extra={}) {
    if (pending) return;
    $('online-error').textContent = '';
    const code = $('online-join-code').value.trim().toUpperCase();
    if (type === 'join' && !/^[A-HJ-NP-Z2-9]{4}$/.test(code)) { $('online-error').textContent = errors.INVALID_CODE; return; }
    pending = true; controls();
    try {
      const ws = await connect();
      ws.send(JSON.stringify({type,requestId:'r'+(++sequence),...(type === 'join' ? {code} : {}),...extra}));
      responseTimer = setTimeout(() => { $('online-error').textContent = '応答がありません。再接続してください。'; socket?.close(); finish(); },CONNECTION_TIMING.responseTimeoutMs);
    } catch(error) { queuedTeamLock=null;leaveToTitle=false;$('online-error').textContent = error.message; finish(); }
  }
  $('online-endpoint').oninput=()=>{controls();if(!inRoom)$('online-connection').textContent=connectionTarget(location,$('online-endpoint').value).message;};
  $('online-copy-code').onclick=async()=>{try{await navigator.clipboard.writeText($('online-code').textContent);notice('合言葉をコピーしました。');}catch{notice('コピーできませんでした。表示された4文字を選択してコピーしてください。');}};
  document.querySelectorAll('[data-online-format]').forEach(b=>b.onclick=()=>{$('online-format').value=b.dataset.onlineFormat;controls();});
  $('online-create').onclick = () => command('create',{format:$('online-format').value});
  $('online-join-form').onsubmit = event => { event.preventDefault(); command('join'); };
  $('online-leave').onclick = () => {if(confirm('部屋から退出しますか？'))command('leave');};
  document.querySelector('#online-lobby a[href="./index.html"]').onclick=event=>{if(!inRoom)return;event.preventDefault();if(!pending&&confirm('部屋から退出してタイトルへ戻りますか？')){leaveToTitle=true;command('leave');}};
  const setupMeta=()=>({dataVersion:localVersion,setupRevision:roomState?.ownRental?.revision});
  $('online-rental-lock').onclick=()=>{if(pending)return;browsingTeams=false;if(roomState.format==='vs6'&&roomState.ownRental.teamId===displayedTeamId)return command('rental_lock',setupMeta());if(roomState.format==='vs6')queuedTeamLock={id:displayedTeamId,revision:roomState.ownRental.revision};command('rental_team',{teamId:displayedTeamId,...setupMeta()});};
  $('online-team-back').onclick=()=>{browsingTeams=true;renderSetup();};
  $('online-selection-confirm').onclick=()=>command('rental_confirm',setupMeta());
  $('online-ready').onclick=()=>{if(!roomState.ready[roomState.you])battleMusic.prime();command('ready',{ready:!roomState.ready[roomState.you],dataVersion:localVersion,...(roomState.format!=='legacy'?{setupRevision:roomState.ownRental.revision}:{})});};
  $('online-setup').onclick=event=>{const button=event.target.closest('button');if(!button||button.disabled||pending)return;if(button.dataset.rentalPage){const i=catalog.rentalTeams.findIndex(t=>t.id===displayedTeamId);displayedTeamId=catalog.rentalTeams[i+Number(button.dataset.rentalPage)]?.id??displayedTeamId;renderSetup();return;}if(button.dataset.rentalInspect){const c=catalog.rentalTeams.flatMap(t=>t.members).find(c=>c?.individual_id===button.dataset.rentalInspect);if(c){$('online-rental-details').innerHTML=rentalInspectMarkup(c,elements);$('online-rental-details').showModal();}return;}
    if(button.dataset.rentalTeam)return command('rental_team',{teamId:button.dataset.rentalTeam,...setupMeta()});
    const pick=button.dataset.onlinePick,remove=button.dataset.onlineRemove,chosenLead=button.dataset.onlineLead;let next=[...team];if(pick)next=next.includes(pick)?next.filter(id=>id!==pick):[...next,pick];if(remove)next=next.filter(id=>id!==remove);const nextLead=chosenLead||(next.includes(lead)?lead:next[0]||null);if(roomState.format!=='legacy'){if(chosenLead)command('rental_lead',{lead:chosenLead,...setupMeta()});else if(pick||remove)command('rental_selection',{ids:next,...setupMeta()});return;}if(pick||remove||chosenLead)command('team',{team:next,lead:nextLead,dataVersion:localVersion});};
  $('online-rental-details').onclick=event=>{if(event.target.closest('[data-rental-detail-close]'))$('online-rental-details').close();};
  window.addEventListener('pagehide', () => {battleMusic.leave();connectionAbort?.abort();if(resumeInfo?.active){resumeInfo.expiresAt=Date.now()+resumeInfo.reconnectGraceMs;saveResume();}socket?.close(1000,'Leaving page');});
  if(resumeInfo?.active){$('online-endpoint').value=resumeInfo.endpoint;retryResume();}
  controls();
})();
