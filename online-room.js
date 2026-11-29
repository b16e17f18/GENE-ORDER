import {loadLocalDataVersion} from './online-data.mjs';
import {attributes,renderInitialBattle,bindOnlineBattle} from './online-battle-view.mjs?phase=4';
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const errors = { INVALID_MESSAGE:'入力が正しくありません。', INVALID_CODE:'合言葉は英数字16文字です。', ROOM_NOT_FOUND:'その合言葉の部屋はありません。', ROOM_FULL:'部屋は満員です。', ALREADY_IN_ROOM:'先に現在の部屋を退出してください。', NOT_IN_ROOM:'部屋に参加していません。', SERVER_FULL:'サーバーが混み合っています。', RATE_LIMIT:'操作が多すぎます。少し待って再接続してください。', DUPLICATE_REQUEST:'同じ操作を重複して送信できません。', INVALID_TEAM:'3体と先発を正しく指定してください。', DATA_MISMATCH:'CSVのバージョンが一致しません。ページとサーバーのデータを確認してください。', BATTLE_STARTED:'戦闘開始後は編成・準備状態を変更できません。', ROOM_CLOSED:'この部屋は戦闘開始済みです。', BATTLE_INIT_FAILED:'戦闘初期化に失敗しました。', ILLEGAL_ACTION:'その行動は現在選択できません。', WRONG_TURN:'ターンが一致しません。', STALE_REVISION:'古い入力は受け付けられません。', ACTION_LOCKED:'このターンの行動は確定済みです。', WRONG_PHASE:'現在は入力を受け付けていません。', BATTLE_FINISHED:'この戦闘は終了しています。', ILLEGAL_REPLACEMENT:'その交代先は選択できません。', WRONG_BATTLE:'対戦IDが一致しません。', NOT_IN_BATTLE:'対戦を開始していません。', DUPLICATE_ACK:'演出完了は通知済みです。' };
  let socket = null, connecting = null, inRoom = false, sequence = 0, pending = false, responseTimer;
  let catalog=null,roomState=null,team=[],lead=null,localVersion=null,battleId=null,battleUI=null;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const elements=new Map();
  function renderSetup() {
    if(!catalog||!inRoom)return;
    $('online-selected').innerHTML=team.map(id=>{const c=catalog.roster.find(c=>c.character_id===id);return '<div class="selected-slot is-filled"><div class="slot-name">'+esc(c.name)+(id===lead?'（先発）':'')+'</div><div class="setup-actions"><button class="small-button" type="button" data-online-lead="'+id+'" '+(id===lead?'disabled':'')+'>先発にする</button><button class="small-button" type="button" data-online-remove="'+id+'">外す</button></div></div>';}).join('')||'<div class="selected-slot">未編成</div>';
    $('online-roster').innerHTML=catalog.roster.map(c=>{const selected=team.includes(c.character_id);return '<article class="character-card '+(selected?'is-selected':'')+'"><button type="button" class="card-select-button" data-online-pick="'+c.character_id+'" '+(!selected&&team.length>=catalog.teamSize?'disabled':'')+'><div class="card-topline"><span class="card-name">'+esc(c.name)+'</span><span class="go-card-attributes">'+attributes(c.elements,elements)+'</span></div><div class="card-image-frame"><img src="'+esc(c.imageSrc)+'" alt=""></div><div class="card-slot-meta">スロット '+c.slot+'</div></button></article>';}).join('');
    controls();
  }
  loadLocalDataVersion().then(version=>{localVersion=version;controls();}).catch(error=>{$('online-data-status').textContent=error.message;});
  const local = ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  $('online-endpoint').value = local ? 'ws://127.0.0.1:8787/ws' : '';
  function controls() {
    $('online-create').disabled = inRoom || pending;
    $('online-join').disabled = inRoom || pending;
    $('online-join-code').disabled = inRoom || pending;
    $('online-endpoint').disabled = inRoom || pending;
    $('online-leave').disabled = !inRoom || pending;
    $('online-room').hidden = !inRoom;
    $('online-setup').hidden = !inRoom || !catalog || roomState?.phase!=='preparing';
    const ready=!!roomState?.ready?.[roomState?.you],matching=localVersion&&localVersion===catalog?.dataVersion;
    $('online-ready').textContent=ready?'準備完了を取り消す':'準備完了';
    $('online-ready').disabled=pending||!inRoom||roomState?.phase!=='preparing'||!matching||(!ready&&team.length!==catalog?.teamSize);
    if(localVersion)$('online-data-status').textContent=!catalog?'正式CSVを読み込みました。入室してください。':matching?'正式CSVの一致を確認しました。':'CSVのバージョンが一致しません。';
    if(roomState)$('online-ready-status').textContent='自分：'+(ready?'準備完了':'編成中')+' ／ 相手：'+(roomState.ready?.[roomState.you==='host'?'guest':'host']?'準備完了':'準備待ち');
    $('online-setup').querySelectorAll('[data-online-pick],[data-online-remove],[data-online-lead]').forEach(button=>{button.disabled=pending||!matching||roomState?.phase!=='preparing'||(button.dataset.onlinePick?!team.includes(button.dataset.onlinePick)&&team.length>=catalog?.teamSize:button.dataset.onlineLead===lead);});
    const exit=$('online-battle-leave');if(exit)exit.disabled=pending||!inRoom;
  }
  function notice(text) {
    const li = document.createElement('li'); li.textContent = text; $('online-notices').append(li);
    while ($('online-notices').children.length > 12) $('online-notices').firstElementChild.remove();
  }
  function finish() { pending = false; clearTimeout(responseTimer); controls(); }
  function resetRoom() { battleUI?.dispose();battleUI=null;inRoom = false;roomState=null;team=[];lead=null;battleId=null;$('online-battle').replaceChildren();$('online-battle').hidden=true;$('online-lobby').hidden=false; $('online-code').textContent = ''; $('online-self').textContent = ''; $('online-peer').textContent = ''; }
  async function connect() {
    if (connecting) return connecting;
    let url; try { url = new URL($('online-endpoint').value); } catch { throw Error('通信サーバーURLを設定してください。'); }
    if (!['ws:','wss:'].includes(url.protocol) || url.pathname !== '/ws' || url.username || url.password || url.search || url.hash || (location.protocol === 'https:' && url.protocol !== 'wss:')) throw Error('接続先を設定してください。HTTPSの画面ではwss://が必要です。');
    if (socket?.readyState === WebSocket.OPEN && socket.url === url.href) return socket;
    if (socket) { const previous = socket; socket = null; previous.close(); }
    connecting = new Promise((done,reject) => {
      const ws = new WebSocket(url.href); socket = ws; let opened = false;
      const timeout = setTimeout(() => { reject(Error('接続がタイムアウトしました。')); ws.close(); }, 8000);
      $('online-connection').textContent = '接続中…';
      ws.onopen = () => { opened = true; clearTimeout(timeout); $('online-connection').textContent = '接続済み'; done(ws); };
      ws.onerror = () => { if (socket !== ws) return; $('online-error').textContent = '通信サーバーに接続できません。接続先と起動状態を確認してください。'; };
      ws.onclose = () => { clearTimeout(timeout); if (socket !== ws) return; socket = null; connecting = null; const wasInRoom = inRoom; resetRoom(); finish(); $('online-connection').textContent = '切断されました'; if (wasInRoom) notice('接続が切れたため部屋から退出しました。'); if (!opened) reject(Error('通信サーバーに接続できません。')); };
      ws.onmessage = event => {
        if (socket !== ws) return;
        let data; try { data = JSON.parse(event.data); } catch { return; }
        if (data.protocol !== 1) return;
        if(data.type==='catalog'){catalog=data;elements.clear();for(const e of catalog.elements)elements.set(e.id,e.name);renderSetup();}
        if(['battle_prompt','battle_update','battle_finished','battle_stopped'].includes(data.type)){battleUI?.handle(data);finish();}
        if(data.type==='battle_initial'){
          if(battleId===data.battle_id||!inRoom)return;
          battleId=data.battle_id;const id=battleId;
          renderInitialBattle(data,elements).then(view=>{if(battleId!==id||!inRoom)return;$('online-battle').replaceChildren(view);$('online-lobby').hidden=true;$('online-battle').hidden=false;battleUI=bindOnlineBattle(view,data,elements,payload=>{if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({...payload,requestId:'r'+(++sequence)}));},catalog.effectiveness);if(roomState?.phase==='ended')battleUI.stop();if(roomState?.phase==='ended')$('online-battle-message').textContent='相手が退出・切断したため、この対戦は停止しました。';$('online-battle-leave').onclick=()=>command('leave');finish();}).catch(error=>{$('online-error').textContent=error.message;finish();});
        }
        if (data.type === 'error') { const text=errors[data.code] || data.code; $('online-error').textContent=text;battleUI?.error(text);finish(); }
        if (data.type === 'left') { resetRoom(); notice('部屋を退出しました。'); finish(); }
        if (data.type === 'room') {
          if (typeof data.code !== 'string' || !/^[A-HJ-NP-Z2-9]{16}$/.test(data.code) || !['host','guest'].includes(data.you) || typeof data.members?.host !== 'boolean' || typeof data.members?.guest !== 'boolean') return;
          const first = !inRoom; inRoom = true;roomState=data;team=[...(data.ownTeam?.ids||[])];lead=data.ownTeam?.lead||null;
          $('online-code').textContent = data.code.match(/.{1,4}/g).join('-');
          $('online-self').textContent = '自分：参加中（' + (data.you === 'host' ? 'ホスト' : 'ゲスト') + '）';
          $('online-peer').textContent = data.members[data.you === 'host' ? 'guest' : 'host'] ? '相手：参加中' : '相手：入室待ち';
          if (first) notice(data.event === 'created' ? '部屋を作成しました。合言葉を相手に伝えてください。' : '部屋に参加しました。');
          else if (data.event === 'peer_joined') notice('相手が入室しました。');
          if (data.event === 'peer_left') notice(data.reason === 'disconnect' ? '相手の接続が切れました。' : '相手が退出しました。');
          if(data.phase==='ended')battleUI?.stop();
          if(data.phase==='ended'&&$('online-battle-message'))$('online-battle-message').textContent='相手が退出・切断したため、この対戦は停止しました。';
          renderSetup();finish();
        }
      };
    });
    try { return await connecting; } finally { connecting = null; }
  }
  async function command(type,extra={}) {
    if (pending) return;
    $('online-error').textContent = '';
    const code = $('online-join-code').value.trim().replace(/[\s-]/g,'').toUpperCase();
    if (type === 'join' && !/^[A-HJ-NP-Z2-9]{16}$/.test(code)) { $('online-error').textContent = errors.INVALID_CODE; return; }
    pending = true; controls();
    try {
      const ws = await connect();
      ws.send(JSON.stringify({type,requestId:'r'+(++sequence),...(type === 'join' ? {code} : {}),...extra}));
      responseTimer = setTimeout(() => { $('online-error').textContent = '応答がありません。再接続してください。'; socket?.close(); finish(); },8000);
    } catch(error) { $('online-error').textContent = error.message; finish(); }
  }
  $('online-create').onclick = () => command('create');
  $('online-join-form').onsubmit = event => { event.preventDefault(); command('join'); };
  $('online-leave').onclick = () => command('leave');
  $('online-ready').onclick=()=>command('ready',{ready:!roomState.ready[roomState.you],dataVersion:localVersion});
  $('online-setup').onclick=event=>{const button=event.target.closest('button');if(!button||button.disabled||pending)return;const pick=button.dataset.onlinePick,remove=button.dataset.onlineRemove,chosenLead=button.dataset.onlineLead;let next=[...team];if(pick)next=next.includes(pick)?next.filter(id=>id!==pick):[...next,pick];if(remove)next=next.filter(id=>id!==remove);const nextLead=chosenLead||(next.includes(lead)?lead:next[0]||null);if(pick||remove||chosenLead)command('team',{team:next,lead:nextLead,dataVersion:localVersion});};
  window.addEventListener('pagehide', () => socket?.close(1000,'Leaving page'));
  controls();
})();
